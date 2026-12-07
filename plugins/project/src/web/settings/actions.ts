import { composer } from '@sand/composer/contract'
import type { SavedFolder } from '@sand/folders/contract'
import { picker, type Picker } from '@sand/picker/contract'
import { settings } from '@sand/settings/contract'
import type { IconName } from '@sand/ui-kit/contract'
import { shell } from '@sand/ui-shell/contract'
import { oneLine } from '@sand/util'
import { draftRouteKind, type FolderLocation } from '@sand/web-client/contract'
import type { ProjectsContext } from '../context'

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

function openFolderThread(ctx: ProjectsContext, folder: SavedFolder) {
  const target = ctx.savedFolders.locations(folder).find(location => startable(ctx, location))
  if (target) openAt(ctx, target)
}

async function renameFolder(ctx: ProjectsContext, ask: Picker, folder: SavedFolder) {
  const name = oneLine((await ask.input('Rename folder', folder.name)) ?? '')
  if (name && name !== folder.name) await ctx.savedFolders.update({ id: folder.id, name })
}

async function addSavedFolder(ctx: ProjectsContext) {
  const ask = ctx.get(picker)
  if (!ask) return
  const path = oneLine((await ask.input('Add saved folder', '')) ?? '')
  if (!path) return
  await ctx.savedFolders.add({ folder: path })
}

function folderEntries(ctx: ProjectsContext, folder: SavedFolder): ActionEntry[] {
  const ask = ctx.get(picker)
  const canStart = ctx.savedFolders.locations(folder).some(location => startable(ctx, location))
  return [
    { label: 'New thread', icon: 'message', disabled: !canStart, run: () => openFolderThread(ctx, folder) },
    ...(ask ? [{ label: 'Rename…', icon: 'pencil' as const, run: () => renameFolder(ctx, ask, folder) }] : []),
  ]
}

function removeLocationEntries(ctx: ProjectsContext, folder: SavedFolder): ActionEntry[] {
  return ctx.savedFolders.locations(folder).map(location => ({
    label: `Remove from ${ctx.pcs.name(location.device)}`,
    icon: 'x',
    run: () => ctx.savedFolders.remove({ id: folder.id, pc: location.device }, location.device),
  }))
}

export { addSavedFolder, folderEntries, openAt, removeLocationEntries, startable, type ActionEntry }
