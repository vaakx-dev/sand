import { isRecord, serial, uuid } from '@sand/util'
import { expandHome, readState, writeAtomic } from '@sand/util/fs'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import type {
  FolderAddInput,
  FolderRootInput,
  FolderUpdateInput,
  RemovedFolder,
  SavedFolder,
  SavedFolderList,
  SavedFolders,
} from './contract'

interface FolderStoreOptions {
  home: string
  device: string
  onChange?(list: SavedFolderList): void
}

const DEFAULT_ROOT = '~/Projects'
const FOLDERS_FILE = 'folders.json'
const ROOT_FILE = 'folder-root.json'

function normalizePath(path: string): string {
  return resolve(expandHome(path.trim()))
}

function parseFolderMap(raw: unknown): Record<string, string> {
  if (!isRecord(raw)) return {}
  const entries = Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim().length > 0)
  return Object.fromEntries(entries.map(([pc, path]) => [pc, path.trim()]))
}

function parseSavedFolder(raw: unknown): SavedFolder | undefined {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') return undefined
  const icon = typeof raw.icon === 'string' || raw.icon === null ? raw.icon : undefined
  return {
    id: raw.id,
    name: raw.name,
    folders: parseFolderMap(raw.folders),
    ...(icon !== undefined && { icon }),
    ...(typeof raw.pinned === 'boolean' && { pinned: raw.pinned }),
    ...(typeof raw.archived === 'boolean' && { archived: raw.archived }),
  }
}

function parseFolderList(raw: unknown): SavedFolder[] {
  if (!Array.isArray(raw)) return []
  return raw.map(parseSavedFolder).filter((item): item is SavedFolder => item !== undefined)
}

function parseRoot(raw: unknown): string {
  if (isRecord(raw) && typeof raw.root === 'string' && raw.root.trim().length > 0) return raw.root.trim()
  return DEFAULT_ROOT
}

function standingPatch({ pinned, archived }: Pick<FolderUpdateInput, 'pinned' | 'archived'>): Pick<SavedFolder, 'pinned' | 'archived'> {
  if (pinned) return { pinned: true, archived: false }
  if (archived) return { archived: true, pinned: false }
  return {
    ...(pinned !== undefined && { pinned }),
    ...(archived !== undefined && { archived }),
  }
}

function sortedFolders(items: SavedFolder[]): SavedFolder[] {
  return [...items].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
}

function cloneFolder(folder: SavedFolder): SavedFolder {
  return { ...folder, folders: { ...folder.folders } }
}

function ensureDirectory(path: string, initGit: boolean): void {
  mkdirSync(path, { recursive: true })
  if (initGit) Bun.spawnSync(['git', 'init', path], { stdout: 'ignore', stderr: 'ignore' })
}

async function createFolderStore({ home, device, onChange }: FolderStoreOptions): Promise<SavedFolders> {
  const foldersFile = join(home, FOLDERS_FILE)
  const rootFile = join(home, ROOT_FILE)
  const queue = serial()

  let items = (await readState(foldersFile, parseFolderList)) ?? []
  let rootPath = normalizePath((await readState(rootFile, parseRoot)) ?? DEFAULT_ROOT)

  function snapshot(): SavedFolderList {
    return {
      device,
      home: homedir(),
      sep,
      root: rootPath,
      folders: sortedFolders(items).map(cloneFolder),
    }
  }

  async function saveItems(next: SavedFolder[]): Promise<void> {
    items = next
    await queue(() => writeAtomic(foldersFile, `${JSON.stringify(items, null, 2)}\n`))
    onChange?.(snapshot())
  }

  function requireFolder(id: string): SavedFolder {
    const found = items.find(item => item.id === id)
    if (!found) throw new Error(`Unknown folder ${id}`)
    return found
  }

  function resolveNewPath(input: FolderAddInput): { name: string; path: string; createDir: boolean } {
    if (input.folder) {
      const path = normalizePath(input.folder)
      const name = input.name?.trim() || basename(path)
      return { name, path, createDir: Boolean(input.git) }
    }
    const name = input.name?.trim()
    if (!name) throw new Error('Give a folder path or name')
    return { name, path: join(rootPath, name), createDir: true }
  }

  const service: SavedFolders = {
    list: () => snapshot(),

    get(id) {
      const found = items.find(item => item.id === id)
      return found ? cloneFolder(found) : undefined
    },

    async add(input) {
      const pc = input.pc ?? device
      if (input.copyOf) {
        const existing = requireFolder(input.copyOf)
        const path = input.folder ? normalizePath(input.folder) : join(rootPath, existing.name)
        if (!input.folder || input.git) ensureDirectory(path, Boolean(input.git))
        const updated: SavedFolder = {
          ...existing,
          folders: { ...existing.folders, [pc]: path },
          ...(input.icon !== undefined && { icon: input.icon }),
        }
        await saveItems(items.map(item => (item.id === existing.id ? updated : item)))
        return cloneFolder(updated)
      }

      const { name, path, createDir } = resolveNewPath(input)
      if (createDir) ensureDirectory(path, Boolean(input.git))
      const created: SavedFolder = {
        id: uuid(),
        name,
        folders: { [pc]: path },
        ...(input.icon !== undefined && { icon: input.icon }),
      }
      await saveItems([...items, created])
      return cloneFolder(created)
    },

    async update(input) {
      const existing = requireFolder(input.id)
      const folders = input.folders
        ? Object.fromEntries(Object.entries(input.folders).map(([pc, path]) => [pc, normalizePath(path)]))
        : existing.folders
      const updated: SavedFolder = {
        ...existing,
        ...(input.name !== undefined && { name: input.name }),
        folders,
        ...(input.icon !== undefined && { icon: input.icon }),
        ...standingPatch(input),
      }
      await saveItems(items.map(item => (item.id === existing.id ? updated : item)))
      return cloneFolder(updated)
    },

    async remove(input): Promise<SavedFolder | RemovedFolder> {
      const existing = requireFolder(input.id)
      if (input.pc) {
        if (!(input.pc in existing.folders)) throw new Error(`${existing.name} has no folder on ${input.pc}`)
        const { [input.pc]: _removed, ...rest } = existing.folders
        if (Object.keys(rest).length > 0) {
          const updated: SavedFolder = { ...existing, folders: rest }
          await saveItems(items.map(item => (item.id === existing.id ? updated : item)))
          return cloneFolder(updated)
        }
      }
      await saveItems(items.filter(item => item.id !== existing.id))
      return { id: existing.id, removed: true }
    },

    async root(input?: FolderRootInput) {
      if (input?.folder) {
        rootPath = normalizePath(input.folder)
        await queue(() => writeAtomic(rootFile, `${JSON.stringify({ root: rootPath })}\n`))
        onChange?.(snapshot())
      }
      return { root: rootPath }
    },
  }

  return service
}

export { createFolderStore, type FolderStoreOptions }
