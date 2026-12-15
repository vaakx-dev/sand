import { fileHash, writeAtomic } from '@sand/util/fs'
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { z } from 'zod'
import type { Extension } from '../extensions/discover'
import type { Asset, Bundle, Modules } from './build'
import { createEncodedCache } from './compress'
import { styleInputs } from './styles'

interface BundleCacheOptions {
  dir: string
  build: string
  appRoot?: string
}

interface CacheKeyInput {
  build: string
  extensions: Extension[]
  modules: Modules
  virtual: { extensions: string; deferred: Record<string, string> }
}

type Slice = [offset: number, length: number]
type InputStamp = [path: string, mtimeMs: number, size: number]

interface CachedAsset {
  path: string
  type: string
  body: Slice
  br?: Slice
  gzip?: Slice
}

interface CacheHeader {
  version: typeof CACHE_VERSION
  key: string
  entry: string
  preload: string[]
  bundled: string[]
  optimized: boolean
  payloadBytes: number
  payloadHash: string
  assets: CachedAsset[]
  inputs: InputStamp[]
}

const CACHE_VERSION = 1
const SOURCE_BUILD = 'source'
const MAGIC = new TextEncoder().encode('SANDWEB1')
const HEADER_PREFIX_BYTES = MAGIC.byteLength + 4
const KEY_LENGTH = 24
const CACHE_EXTENSION = '.bundle'
const MAX_CACHE_ENTRIES = 3
const OPTIMIZE_DELAY_MS = 3000
const TEMP_TTL_MS = 60_000
const BUNDLER_FILES = [
  ...styleInputs,
  join(import.meta.dir, 'styles.ts'),
  join(import.meta.dir, 'build.ts'),
  join(import.meta.dir, 'compress.ts'),
  join(import.meta.dir, 'virtual.ts'),
  join(import.meta.dir, 'cache.ts'),
]

const sliceSchema = z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()])

const assetSchema = z.object({
  path: z.string(),
  type: z.string(),
  body: sliceSchema,
  br: sliceSchema.optional(),
  gzip: sliceSchema.optional(),
})

const headerSchema = z.object({
  version: z.literal(CACHE_VERSION),
  key: z.string(),
  entry: z.string(),
  preload: z.array(z.string()),
  bundled: z.array(z.string()),
  optimized: z.boolean().default(false),
  payloadBytes: z.number().int().nonnegative(),
  payloadHash: z.string(),
  assets: z.array(assetSchema),
  inputs: z.array(z.tuple([z.string(), z.number(), z.number().int().nonnegative()])),
})

const cacheFile = (dir: string, key: string) => join(dir, `${key}${CACHE_EXTENSION}`)

const isVirtualPath = (path: string) => /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path) && !/^[a-zA-Z]:/.test(path)

const resolveInputPath = (path: string) => {
  const crossDrive = path.match(/(?:^|[/\\])([A-Za-z]:[/\\].*)$/)
  return resolve(crossDrive ? crossDrive[1]! : path)
}

const insideRoot = (filePath: string, root: string) => {
  const rel = relative(root, filePath)
  return !rel.startsWith('..') && !isAbsolute(rel)
}

const hasMagic = (bytes: Uint8Array) => {
  if (bytes.byteLength < HEADER_PREFIX_BYTES) return false
  for (let index = 0; index < MAGIC.byteLength; index++) {
    if (bytes[index] !== MAGIC[index]) return false
  }
  return true
}

const validSlice = ([offset, length]: Slice, limit: number) => offset + length <= limit

const sliceOf = (payload: Uint8Array<ArrayBuffer>, [offset, length]: Slice) =>
  new Uint8Array(payload.buffer, payload.byteOffset + offset, length)

const parseCache = (bytes: Uint8Array<ArrayBuffer>, expectedKey: string) => {
  if (!hasMagic(bytes)) return undefined
  const headerLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(MAGIC.byteLength, true)
  const payloadStart = HEADER_PREFIX_BYTES + headerLength
  if (payloadStart > bytes.byteLength) return undefined
  let raw: unknown
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes.subarray(HEADER_PREFIX_BYTES, payloadStart)))
  } catch {
    return undefined
  }
  const parsed = headerSchema.safeParse(raw)
  if (!parsed.success) return undefined
  const header = parsed.data
  if (header.key !== expectedKey) return undefined
  const payload = new Uint8Array(bytes.buffer, bytes.byteOffset + payloadStart, bytes.byteLength - payloadStart)
  if (payload.byteLength !== header.payloadBytes) return undefined
  if (Bun.hash(payload).toString(16) !== header.payloadHash) return undefined
  for (const asset of header.assets) {
    if (!validSlice(asset.body, payload.byteLength)) return undefined
    if (asset.br && !validSlice(asset.br, payload.byteLength)) return undefined
    if (asset.gzip && !validSlice(asset.gzip, payload.byteLength)) return undefined
  }
  return { header, payload }
}

const inputsFresh = async (inputs: InputStamp[]) => {
  const checks = await Promise.all(
    inputs.map(async ([path, mtimeMs, size]) => {
      try {
        const info = await stat(path)
        return info.mtimeMs === mtimeMs && info.size === size
      } catch {
        return false
      }
    }),
  )
  return checks.every(Boolean)
}

const hydrateBundle = (header: CacheHeader, payload: Uint8Array<ArrayBuffer>): Bundle => {
  const assets = new Map<string, Asset>()
  for (const entry of header.assets) {
    const body = sliceOf(payload, entry.body)
    const precomputed =
      entry.br || entry.gzip
        ? {
            ...(entry.br && { br: sliceOf(payload, entry.br) }),
            ...(entry.gzip && { gzip: sliceOf(payload, entry.gzip) }),
          }
        : undefined
    assets.set(entry.path, { type: entry.type, body, encoded: createEncodedCache(body, precomputed) })
  }
  return { entry: header.entry, preload: header.preload, assets, bundled: header.bundled, problems: [], failed: {} }
}

const trackedInputs = (inputPaths: string[], { build, appRoot }: BundleCacheOptions) => {
  const root = build !== SOURCE_BUILD && appRoot ? resolve(appRoot) : undefined
  const resolved = new Set<string>()
  for (const path of inputPaths) {
    if (isVirtualPath(path)) continue
    const absolute = resolveInputPath(path)
    if (root && insideRoot(absolute, root)) continue
    resolved.add(absolute)
  }
  if (build === SOURCE_BUILD) {
    for (const file of BUNDLER_FILES) resolved.add(resolve(file))
  }
  return [...resolved].sort()
}

const stampInputs = async (paths: string[]): Promise<InputStamp[] | undefined> => {
  try {
    return await Promise.all(
      paths.map(async path => {
        const info = await stat(path)
        return [path, info.mtimeMs, info.size] as InputStamp
      }),
    )
  } catch {
    return undefined
  }
}

const encodeBundle = async (key: string, built: Bundle, inputs: InputStamp[], optimized: boolean) => {
  const eager = new Set([built.entry, ...built.preload])
  const chunks: Uint8Array[] = []
  const assets: CachedAsset[] = []
  let offset = 0
  const append = (data: Uint8Array): Slice => {
    const slice: Slice = [offset, data.byteLength]
    chunks.push(data)
    offset += data.byteLength
    return slice
  }

  for (const [path, asset] of built.assets) {
    const body = append(asset.body)
    if (eager.has(path)) {
      const [brData, gzipData] = await Promise.all([asset.encoded.read('br'), asset.encoded.read('gzip')])
      assets.push({ path, type: asset.type, body, br: append(brData), gzip: append(gzipData) })
    } else {
      assets.push({ path, type: asset.type, body })
    }
  }

  const payload = new Uint8Array(offset)
  let cursor = 0
  for (const chunk of chunks) {
    payload.set(chunk, cursor)
    cursor += chunk.byteLength
  }

  const header: CacheHeader = {
    version: CACHE_VERSION,
    key,
    entry: built.entry,
    preload: built.preload,
    bundled: built.bundled,
    optimized,
    payloadBytes: payload.byteLength,
    payloadHash: Bun.hash(payload).toString(16),
    assets,
    inputs,
  }
  const headerBytes = new TextEncoder().encode(JSON.stringify(header))
  const total = new Uint8Array(HEADER_PREFIX_BYTES + headerBytes.byteLength + payload.byteLength)
  total.set(MAGIC, 0)
  new DataView(total.buffer).setUint32(MAGIC.byteLength, headerBytes.byteLength, true)
  total.set(headerBytes, HEADER_PREFIX_BYTES)
  total.set(payload, HEADER_PREFIX_BYTES + headerBytes.byteLength)
  return total
}

const pruneCache = async (dir: string, keepName: string) => {
  const entries = await readdir(dir).catch(() => [])
  const now = Date.now()
  const bundles: { name: string; mtimeMs: number }[] = []
  const removals: Promise<void>[] = []

  for (const name of entries) {
    const full = join(dir, name)
    if (name.endsWith('.tmp')) {
      const info = await stat(full).catch(() => undefined)
      if (info && now - info.mtimeMs > TEMP_TTL_MS) removals.push(rm(full, { force: true }).catch(() => {}))
      continue
    }
    if (!name.endsWith(CACHE_EXTENSION) || name === keepName) continue
    const info = await stat(full).catch(() => undefined)
    bundles.push({ name, mtimeMs: info?.mtimeMs ?? 0 })
  }

  bundles.sort((a, b) => b.mtimeMs - a.mtimeMs)
  for (const stale of bundles.slice(MAX_CACHE_ENTRIES - 1)) {
    removals.push(rm(join(dir, stale.name), { force: true }).catch(() => {}))
  }
  await Promise.all(removals)
}

const cacheKey = ({ build, extensions, modules, virtual }: CacheKeyInput) => {
  const sortedExtensions = [...extensions].sort((a, b) => a.id.localeCompare(b.id))
  const sortedModules = Object.entries(modules).sort(([a], [b]) => a.localeCompare(b))
  const payload = JSON.stringify({
    version: CACHE_VERSION,
    bun: Bun.version,
    build,
    virtual,
    extensions: sortedExtensions,
    modules: sortedModules,
  })
  return fileHash(payload).slice(0, KEY_LENGTH)
}

const scheduleOptimization = (file: string, key: string, built: Bundle, inputs: InputStamp[], original: Uint8Array) => {
  const fingerprint = Bun.hash(original)
  const unchanged = async () => Bun.hash(await Bun.file(file).bytes()) === fingerprint
  const optimize = async () => {
    if (!(await unchanged())) return
    for (const path of [built.entry, ...built.preload]) await built.assets.get(path)?.encoded.optimizeBrotli()
    const encoded = await encodeBundle(key, built, inputs, true)
    if (await unchanged()) await writeAtomic(file, encoded)
  }
  setTimeout(() => void optimize().catch(() => {}), OPTIMIZE_DELAY_MS).unref()
}

const readCachedBundle = async (options: BundleCacheOptions, key: string): Promise<Bundle | undefined> => {
  const file = cacheFile(options.dir, key)
  let bytes: Uint8Array<ArrayBuffer>
  try {
    bytes = await Bun.file(file).bytes()
  } catch {
    return undefined
  }
  const parsed = parseCache(bytes, key)
  if (!parsed) {
    await rm(file, { force: true }).catch(() => {})
    return undefined
  }
  if (!(await inputsFresh(parsed.header.inputs))) return undefined
  const built = hydrateBundle(parsed.header, parsed.payload)
  if (!parsed.header.optimized) scheduleOptimization(file, key, built, parsed.header.inputs, bytes)
  return built
}

const writeCachedBundle = async (options: BundleCacheOptions, key: string, built: Bundle, inputPaths: string[]) => {
  const inputs = await stampInputs(trackedInputs(inputPaths, options))
  if (!inputs) return
  try {
    await mkdir(options.dir, { recursive: true })
    const file = cacheFile(options.dir, key)
    const encoded = await encodeBundle(key, built, inputs, false)
    await writeAtomic(file, encoded)
    scheduleOptimization(file, key, built, inputs, encoded)
    await pruneCache(options.dir, `${key}${CACHE_EXTENSION}`)
  } catch {}
}

export { cacheKey, readCachedBundle, writeCachedBundle, type BundleCacheOptions }
