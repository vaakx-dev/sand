import type { SavedFolder } from '@sand/folders/contract'
import { picker } from '@sand/picker/contract'
import type { Pulse } from '@sand/reactive'
import { settingMark } from '@sand/settings/contract'
import type { ContextMenu } from '@sand/ui-kit/contract'
import { plural } from '@sand/util'
import { derive, dynamicChild } from '@vaakx-dev/vrui'
import type { ProjectsContext } from '../context'
import { addSavedFolder } from './actions'
import { foldersItem } from './items'
import { folderRow } from './row'
import type { SavedFoldersStore } from './store'

function heading(folders: SavedFolder[]) {
  const pcs = new Set(folders.flatMap(folder => Object.keys(folder.folders))).size
  return folders.length ? `${plural(folders.length, 'saved folder')} on ${plural(pcs, 'PC')}` : 'Saved folders'
}

function addButton(ctx: ProjectsContext, store: SavedFoldersStore) {
  if (!ctx.get(picker)) return null
  const { icon, quietButton } = ctx.kit
  return quietButton({ size: 'sm', 'aria-label': 'Add saved folder', onClick: () => void addSavedFolder(ctx, store).catch(() => {}) }, icon('plus', 'sm'), 'Add')
}

function emptyRows(ctx: ProjectsContext, store: SavedFoldersStore) {
  return store.known() ? ctx.kit.emptyState({ text: 'No saved folders yet.' }) : null
}

function rowKey(ctx: ProjectsContext, store: SavedFoldersStore, folder: SavedFolder) {
  const locations = store.locations(folder).map(location => [location.device, location.path, ctx.pcs.online(location.device), ctx.pcs.name(location.device)])
  return JSON.stringify([folder.id, folder.name, locations, ctx.pcs.list().length > 1])
}

function foldersSection(ctx: ProjectsContext, store: SavedFoldersStore, menu: ContextMenu, changes: Pulse) {
  const folders = derive(() => {
    changes.version.get()
    return store.folders()
  })
  return ctx.kit.settingsSection(
    { ...settingMark(foldersItem.id), title: () => heading(folders.get()), action: addButton(ctx, store) },
    ctx.kit.rowList(folders, folder => rowKey(ctx, store, folder), folder => folderRow(ctx, store, menu, folder.get())),
    dynamicChild(
      folders.map(list => list.length === 0),
      empty => (empty ? emptyRows(ctx, store) : null),
    ),
  )
}

export { foldersSection }
