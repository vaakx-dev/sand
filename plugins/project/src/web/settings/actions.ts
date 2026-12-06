import { composer } from '@sand/composer/contract'
import type { SavedFolder } from '@sand/folders/contract'
import { picker, type Picker } from '@sand/picker/contract'
import { settings } from '@sand/settings/contract'
import type { IconName } from '@sand/ui-kit/contract'
import { shell } from '@sand/ui-shell/contract'
import { oneLine } from '@sand/util'
import { draftRouteKind } from '@sand/web-client/contract'
import type { ProjectsContext } from '../context'
import type { FolderLocation, SavedFoldersStore } from './store'

interface ActionEntry {
  label: string
  icon: IconName
  disabled?: boolean
  run(): void | Promise<unknown>
}

function startable(ctx: ProjectsContext, location: FolderLocation) {
  return ctx.pcs.online(location.device)
}

function openAt(ctx: ProjectsContext, target: FolderLocation) {
  const { id } = ctx.threads.plan({ cwd: target.path, device: target.device })
  ctx.get(shell)?.open({ kind: draftRouteKind, id })
  ctx.get(settings)?.close()
  ctx.get(composer)?.focus()
}

function openFolderThread(ctx: ProjectsContext, store: SavedFoldersStore, folder: SavedFolder) {
  const target = store.locations(folder).find(location => startable(ctx, location))
  if (target) openAt(ctx, target)
}

async function renameFolder(store: SavedFoldersStore, ask: Picker, folder: SavedFolder) {
  const name = oneLine((await ask.input('Rename folder', folder.name)) ?? '')
  if (name && name !== folder.name) await store.rename(folder.id, name)
}

async function addSavedFolder(ctx: ProjectsContext, store: SavedFoldersStore) {
  const ask = ctx.get(picker)
  if (!ask) return
  const path = oneLine((await ask.input('Add saved folder', '')) ?? '')
  if (!path) return
  await store.add({ folder: path })
}

function folderEntries(ctx: ProjectsContext, store: SavedFoldersStore, folder: SavedFolder): ActionEntry[] {
  const ask = ctx.get(picker)
  const canStart = store.locations(folder).some(location => startable(ctx, location))
  return [
    { label: 'New thread', icon: 'message', disabled: !canStart, run: () => openFolderThread(ctx, store, folder) },
    ...(ask ? [{ label: 'Rename…', icon: 'pencil' as const, run: () => renameFolder(store, ask, folder) }] : []),
  ]
}

function removeLocationEntries(ctx: ProjectsContext, store: SavedFoldersStore, folder: SavedFolder): ActionEntry[] {
  return store.locations(folder).map(location => ({
    label: `Remove from ${ctx.pcs.name(location.device)}`,
    icon: 'x',
    run: () => store.remove(folder.id, location.device),
  }))
}

export { addSavedFolder, folderEntries, openAt, removeLocationEntries, startable, type ActionEntry }
