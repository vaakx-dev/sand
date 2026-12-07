import { isRecord } from '@sand/util'
import { addonFolders } from '@sand/util/release'
import { readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'

type Table = Record<string, unknown>

interface Discovered {
  id: string
  dir: string
  sand: Table
  contract?: string
  addon?: string
}

const TEMP_ROOT = normalizePath(resolve(tmpdir()))
const builtinCache = new Map<string, Promise<Discovered[]>>()

function normalizePath(path: string) {
  return process.platform === 'win32' ? path.toLowerCase() : path
}

function inTempDir(dir: string) {
  const normalized = normalizePath(dir)
  return normalized === TEMP_ROOT || normalized.startsWith(`${TEMP_ROOT}${sep}`)
}

function skipped(name: string) {
  return name.startsWith('.') || name === 'node_modules'
}

function fileIn(dir: string, table: unknown, key: string) {
  const file = isRecord(table) ? table[key] : undefined
  return typeof file === 'string' ? resolve(dir, file) : undefined
}

async function readManifest(dir: string): Promise<Table | undefined> {
  try {
    const text = await Bun.file(join(dir, 'package.json')).text()
    const manifest: unknown = JSON.parse(text)
    return isRecord(manifest) ? manifest : {}
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') return undefined
    return {}
  }
}

function discoveredFrom(dir: string, manifest: Table, options?: { id?: string; addon?: string }): Discovered {
  const id = options?.id ?? (typeof manifest.name === 'string' ? manifest.name.replace(/^@sand\//, '') : basename(dir))
  const sand = isRecord(manifest.sand) ? manifest.sand : {}
  const contract = fileIn(dir, manifest.exports, './contract')
  return {
    id,
    dir,
    sand,
    ...(contract && { contract }),
    ...(options?.addon && { addon: options.addon }),
  }
}

async function subfolders(dir: string) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  return entries.filter(entry => (entry.isDirectory() || entry.isSymbolicLink()) && !skipped(entry.name)).map(entry => join(dir, entry.name))
}

async function discoverTree(dir: string, addon?: string): Promise<Discovered[]> {
  const children = await subfolders(dir)
  const found = await Promise.all(
    children.map(async child => {
      const manifest = await readManifest(child)
      return manifest !== undefined ? [discoveredFrom(child, manifest, { addon })] : discoverTree(child, addon)
    }),
  )
  return found.flat()
}

function builtinPlugins(root: string): Promise<Discovered[]> {
  const key = resolve(root)
  if (inTempDir(key)) return discoverTree(key)
  const cached = builtinCache.get(key)
  if (cached) return cached
  const pending = discoverTree(key).catch(error => {
    builtinCache.delete(key)
    throw error
  })
  builtinCache.set(key, pending)
  return pending
}

async function addonPlugins(root: string, build: string): Promise<Discovered[]> {
  const folders = await addonFolders(root, build)
  const found = await Promise.all(folders.map(folder => discoverTree(folder, basename(folder))))
  return found.flat()
}

async function ownPlugins(root: string): Promise<Discovered[]> {
  const folders = await subfolders(root)
  const manifests = await Promise.all(folders.map(readManifest))
  return folders.flatMap((dir, index) => {
    const manifest = manifests[index]
    return manifest !== undefined ? [discoveredFrom(dir, manifest, { id: basename(dir) })] : []
  })
}

async function pathPlugin(path: string): Promise<Discovered> {
  const manifest = (await readManifest(path)) ?? {}
  return discoveredFrom(path, manifest, { id: path })
}

async function userPlugins(root: string, table: unknown, build: string): Promise<Discovered[]> {
  const paths = Object.keys(isRecord(table) ? table : {}).filter(id => isAbsolute(id))
  const [own, addons, explicit] = await Promise.all([ownPlugins(root), addonPlugins(root, build), Promise.all(paths.map(pathPlugin))])
  return [...own, ...addons, ...explicit]
}

async function sandOf(dir: string): Promise<Table> {
  const manifest = await readManifest(dir)
  return manifest && isRecord(manifest.sand) ? manifest.sand : {}
}

function entryIn(dir: string, sand: Table, place: string) {
  return fileIn(dir, sand, place)
}

function runsNowhere(sand: Table) {
  return !['host', 'runtime', 'print', 'cli', 'web'].some(place => typeof sand[place] === 'string')
}

export { addonPlugins, builtinPlugins, entryIn, runsNowhere, sandOf, userPlugins, type Discovered }
