import { lstat, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { compare } from '../text/compare'
import type { AppFile } from './stamp'

const appFolders = ['apps', 'packages', 'plugins']
const appTopFiles = ['package.json', 'bun.lock', 'tsconfig.json']
export const buildStamp = 'sand-build.json'
export const bundleAsset = 'sand.tar.gz'
export const stampAsset = 'sand-build.json'
export const releaseAsset = 'sand-release.json'
export const androidAsset = 'sand.apk'

const skipped = (name: string) => !name || name.startsWith('.') || name === 'node_modules'

const byPath = (a: { path: string }, b: { path: string }) => compare(a.path, b.path)

export const isAppPath = (path: string) => {
  if (appTopFiles.includes(path)) return true
  if (path.includes('\\') || path.startsWith('/') || /^[a-zA-Z]:/.test(path)) return false
  const segments = path.split('/')
  return segments.length > 1 && appFolders.includes(segments[0]!) && !segments.some(skipped)
}

type Include = (path: string) => boolean

interface AppScan {
  files: { path: string; file: string }[]
  latest: number
}

const walk = async (folder: string, path: string, scan: AppScan, include?: Include) => {
  scan.latest = Math.max(scan.latest, Math.floor((await stat(folder)).mtimeMs))
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (skipped(entry.name)) continue
    const file = join(folder, entry.name)
    const child = `${path}/${entry.name}`
    if (include && !include(child)) continue
    if (entry.isDirectory()) await walk(file, child, scan, include)
    else if (entry.isFile()) {
      scan.latest = Math.max(scan.latest, Math.floor((await stat(file)).mtimeMs))
      scan.files.push({ path: child, file })
    }
  }
}

const topFile = async (root: string, name: string) => {
  const file = join(root, name)
  const info = await lstat(file).catch(() => undefined)
  return info?.isFile() ? { file, mtime: Math.floor(info.mtimeMs) } : undefined
}

const legalFile = /^(licen[cs]e|notice|copying|copyright)([._-]|$)/i

interface ModuleFolder {
  path: string
  dir: string
  files?: string[]
}

const walkModule = async (folder: string, path: string, found: AppFile[], include?: Include, allowed?: Include) => {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (skipped(entry.name)) continue
    const file = join(folder, entry.name)
    const child = `${path}/${entry.name}`
    if (include && !include(child)) continue
    if (entry.isDirectory()) await walkModule(file, child, found, include, allowed)
    else if (entry.isFile() && !entry.name.endsWith('.map') && (!allowed || legalFile.test(entry.name) || allowed(child))) {
      found.push({ path: child, bytes: await Bun.file(file).bytes() })
    }
  }
}

export const moduleFiles = async (deps: ModuleFolder[], include?: Include): Promise<AppFile[]> => {
  const found: AppFile[] = []
  for (const { path, dir, files } of deps) {
    if (!files) {
      await walkModule(dir, path, found, include)
      continue
    }
    const patterns = files.map(pattern => ({ pattern, glob: new Bun.Glob(pattern) }))
    const missing = new Set(patterns)
    const allowed = (child: string) => {
      const name = child.slice(path.length + 1)
      if (name === 'package.json') return true
      const matching = patterns.filter(({ glob }) => glob.match(name))
      for (const glob of matching) missing.delete(glob)
      return matching.length > 0
    }
    await walkModule(dir, path, found, include, allowed)
    for (const { pattern } of missing) throw new Error(`No files match ${path}/${pattern}`)
  }
  return found.sort(byPath)
}

export const scanApp = async (root: string, include?: Include): Promise<AppScan> => {
  const scan: AppScan = { files: [], latest: 0 }
  for (const name of appFolders) {
    const folder = join(root, name)
    if ((await lstat(folder).catch(() => undefined))?.isDirectory()) await walk(folder, name, scan, include)
  }
  for (const name of appTopFiles) {
    const found = await topFile(root, name)
    if (!found) continue
    scan.latest = Math.max(scan.latest, found.mtime)
    scan.files.push({ path: name, file: found.file })
  }
  scan.files.sort(byPath)
  return scan
}
