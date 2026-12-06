import { pcsChange, wireHello } from '@sand/devices-contract'
import {
  folderAdd,
  folderRemove,
  folderRoot,
  foldersChangeWire,
  folderUpdate,
  helloFolders,
  type FolderAddInput,
  type SavedFolder,
  type SavedFolderList,
} from '@sand/folders/contract'
import { sig } from '@vaakx-dev/vrui'
import type { ProjectsContext } from '../context'

interface FolderPlace {
  device: string
  home: string
  sep: string
  root: string
}

interface FolderLocation {
  device: string
  path: string
}

interface SavedFoldersStore {
  known(): boolean
  folders(): SavedFolder[]
  locations(folder: SavedFolder): FolderLocation[]
  place(device: string): FolderPlace
  add(input: FolderAddInput, pc?: string): Promise<SavedFolder>
  rename(id: string, name: string): Promise<SavedFolder>
  remove(id: string, pc?: string): Promise<void>
  setRoot(folder: string, pc: string): Promise<{ root: string }>
}

const FALLBACK_PLACE = { home: '~', sep: '/', root: '~' }

function mergeFolders(lists: Map<string, SavedFolderList>): SavedFolder[] {
  const merged = new Map<string, SavedFolder>()
  for (const list of lists.values()) {
    for (const folder of list.folders) {
      const existing = merged.get(folder.id)
      merged.set(folder.id, existing ? { ...existing, name: folder.name, folders: { ...existing.folders, ...folder.folders } } : { ...folder, folders: { ...folder.folders } })
    }
  }
  return [...merged.values()].sort((first, second) => first.name.localeCompare(second.name))
}

function folderLocations(folder: SavedFolder): FolderLocation[] {
  return Object.entries(folder.folders)
    .map(([device, path]) => ({ device, path }))
    .sort((first, second) => first.device.localeCompare(second.device))
}

function savedFoldersStore(ctx: ProjectsContext): SavedFoldersStore {
  const lists = new Map<string, SavedFolderList>()
  const version = sig(0)

  function bump() {
    version.update(count => count + 1)
  }

  function keep(device: string, list: SavedFolderList) {
    lists.set(device, list)
    bump()
  }

  function readHello() {
    let changed = false
    const home = ctx.wire.hello(helloFolders)
    if (home) {
      lists.set(home.device, home)
      changed = true
    }
    for (const pc of ctx.pcs.list()) {
      const list = ctx.wire.hello(helloFolders, pc.id)
      if (!list) continue
      lists.set(pc.id, list)
      changed = true
    }
    if (changed) bump()
  }

  readHello()
  ctx.on(wireHello, readHello)
  ctx.on(pcsChange, readHello)
  ctx.effect(() => ctx.wire.on(foldersChangeWire, (list, device) => keep(device, list), { from: 'all' }))

  return {
    known() {
      version.get()
      return lists.size > 0
    },
    folders() {
      version.get()
      return mergeFolders(lists)
    },
    locations: folderLocations,
    place(device) {
      version.get()
      const found = lists.get(device)
      return found ? { device: found.device, home: found.home, sep: found.sep, root: found.root } : { ...FALLBACK_PLACE, device }
    },
    add: (input, pc) => ctx.wire.call(folderAdd, input, pc),
    rename: (id, name) => ctx.wire.call(folderUpdate, { id, name }),
    async remove(id, pc) {
      await ctx.wire.call(folderRemove, { id, ...(pc && { pc }) }, pc)
    },
    setRoot: (folder, pc) => ctx.wire.call(folderRoot, { folder, pc }, pc),
  }
}

export { savedFoldersStore, type FolderLocation, type FolderPlace, type SavedFoldersStore }
