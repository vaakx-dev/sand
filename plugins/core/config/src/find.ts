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

const places = ['host', 'runtime', 'print', 'cli', 'web']

function entriesOf(plugin: Discovered): Discovered[] {
  if (!isRecord(plugin.sand.ids)) return [plugin]
  const { ids, features, network, ...shared } = plugin.sand
  for (const place of places) delete shared[place]
  const entries = new Map<string, Table>()
  for (const place of places) {
    const file = plugin.sand[place]
    if (typeof file !== 'string') continue
    const id = typeof ids[place] === 'string' ? ids[place] : plugin.id
    const sand = entries.get(id) ?? { ...shared }
    sand[place] = file
    if (place === 'host' && network) sand.network = network
    entries.set(id, sand)
  }
  const owner = entries.get(plugin.id) ?? entries.values().next().value
  if (!owner) return [plugin]
  if (features) owner.features = features
  return Array.from(entries, ([id, sand]) => ({ ...plugin, id, sand }))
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
      return manifest !== undefined ? entriesOf(discoveredFrom(child, manifest, { addon })) : discoverTree(child, addon)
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

function entryIn(dir: string, sand: Table, place: string) {
  return fileIn(dir, sand, place)
}

function runsNowhere(sand: Table) {
  return !places.some(place => typeof sand[place] === 'string')
}

export { addonPlugins, builtinPlugins, entryIn, runsNowhere, userPlugins, type Discovered }
