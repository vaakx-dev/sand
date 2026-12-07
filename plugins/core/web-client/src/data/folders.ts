import type { Pcs, Wire } from '@sand/devices-contract'
import {
  folderAdd,
  folderList,
  folderRemove,
  folderRoot,
  foldersChangeWire,
  folderUpdate,
  helloFolders,
  type FolderAddInput,
  type FolderRemoveInput,
  type FolderRootInput,
  type FolderUpdateInput,
  type SavedFolder,
  type SavedFolderList,
} from '@sand/folders/contract'
import { sig } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'
import { savedFoldersChange, type ClientSavedFolders, type FolderLocation, type FolderPlace } from '../contract'
import { onPcHello } from '../greeted'

const FALLBACK_PLACE = { home: '~', sep: '/', root: '~' }

function mergeFolders(lists: Map<string, SavedFolderList>, here: string): SavedFolder[] {
  const ordered = [...lists.entries()].sort(([first], [second]) => Number(first === here) - Number(second === here))
  const merged = new Map<string, SavedFolder>()
  for (const [, list] of ordered) {
    for (const folder of list.folders) {
      const existing = merged.get(folder.id)
      merged.set(
        folder.id,
        existing
          ? { ...existing, ...folder, folders: { ...existing.folders, ...folder.folders } }
          : { ...folder, folders: { ...folder.folders } },
      )
    }
  }
  return [...merged.values()].sort((first, second) => first.name.localeCompare(second.name))
}

function folderLocations(folder: SavedFolder): FolderLocation[] {
  return Object.entries(folder.folders)
    .map(([device, path]) => ({ device, path }))
    .sort((first, second) => first.device.localeCompare(second.device))
}

function createSavedFolders(ctx: Context, wire: Wire, pcs: Pcs) {
  const lists = new Map<string, SavedFolderList>()
  const version = sig(0)
  const here = () => pcs.here().id

  function notify() {
    version.update(count => count + 1)
    ctx.emit(savedFoldersChange)
  }

  function keep(device: string, list: SavedFolderList) {
    lists.set(device, list)
    notify()
  }

  function forget(device: string) {
    if (!lists.delete(device)) return
    notify()
  }

  function upsert(folder: SavedFolder, pc?: string) {
    const device = pc ?? here()
    const current = lists.get(device)
    if (!current) return folder
    const folders = [...current.folders.filter(other => other.id !== folder.id), folder]
    lists.set(device, { ...current, folders })
    notify()
    return folder
  }

  for (const pc of pcs.list()) {
    if (!wire.ready(pc.id)) continue
    const found = wire.hello(helloFolders, pc.id)
    if (found) lists.set(pc.id, found)
  }

  onPcHello(ctx, wire, pcs, pc => {
    const found = wire.hello(helloFolders, pc)
    if (found) keep(pc, found)
    else forget(pc)
  })

  ctx.effect(() => wire.on(foldersChangeWire, (list, device) => keep(device, list), { from: 'all' }))

  function all() {
    version.get()
    return mergeFolders(lists, here())
  }

  async function refresh(pc?: string) {
    const target = pc ?? here()
    const found = await wire.call(folderList, {}, target)
    keep(target, found)
    return found
  }

  const service: ClientSavedFolders = {
    known() {
      version.get()
      return lists.size > 0
    },
    list: all,
    active: () => all().filter(folder => !folder.archived),
    archived: () => all().filter(folder => Boolean(folder.archived)),
    get: (id: string) => all().find(folder => folder.id === id),
    device(pc?: string) {
      version.get()
      return lists.get(pc ?? here())
    },
    place(device?: string): FolderPlace {
      version.get()
      const target = device ?? here()
      const found = lists.get(target)
      return found ? { device: found.device, home: found.home, sep: found.sep, root: found.root } : { ...FALLBACK_PLACE, device: target }
    },
    locations: folderLocations,
    add: (input: FolderAddInput, pc?: string) => wire.call(folderAdd, input, pc),
    update: (input: FolderUpdateInput, pc?: string) => wire.call(folderUpdate, input, pc).then(folder => upsert(folder, pc)),
    remove: (input: FolderRemoveInput, pc?: string) => wire.call(folderRemove, input, pc ?? input.pc),
    setRoot: (input: FolderRootInput, pc?: string) => wire.call(folderRoot, input, pc ?? input.pc),
    refresh,
  }

  return { service, forget }
}

type SavedFoldersService = ReturnType<typeof createSavedFolders>

export { createSavedFolders, type SavedFoldersService }
