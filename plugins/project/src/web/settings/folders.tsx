import { Rows, reactView, Watch } from '@sand/web-client/web/contract'
import type { SavedFolder } from '@sand/folders/contract'
import { picker } from '@sand/picker/contract'
import { derive, type Pulse } from '@sand/reactive'
import { settingMark } from '@sand/settings/contract'
import type { ContextMenu } from '@sand/ui-kit/contract'
import { plural } from '@sand/util'
import type { ProjectsContext } from '../context'
import { addSavedFolder } from './actions'
import { foldersItem } from './items'
import { folderRow } from './row'

function heading(folders: SavedFolder[]) {
  const pcs = new Set(folders.flatMap(folder => Object.keys(folder.folders))).size
  return folders.length ? `${plural(folders.length, 'saved folder')} on ${plural(pcs, 'PC')}` : 'Saved folders'
}

function addButton(ctx: ProjectsContext) {
  if (!ctx.get(picker)) return null
  const { icon, quietButton } = ctx.kit
  return quietButton({ size: 'sm', 'aria-label': 'Add saved folder', onClick: () => void addSavedFolder(ctx).catch(() => {}) }, icon('plus', 'sm'), 'Add')
}

function emptyRows(ctx: ProjectsContext) {
  return ctx.savedFolders.known() ? ctx.kit.emptyState({ text: 'No saved folders yet.' }) : null
}

function rowKey(ctx: ProjectsContext, folder: SavedFolder) {
  const locations = ctx.savedFolders
    .locations(folder)
    .map(location => [location.device, location.path, ctx.pcs.online(location.device), ctx.pcs.name(location.device)])
  return JSON.stringify([folder.id, folder.name, locations, ctx.pcs.list().length > 1])
}

function foldersSection(ctx: ProjectsContext, menu: ContextMenu, changes: Pulse) {
  const folders = derive(() => {
    changes.version.get()
    return ctx.savedFolders.list()
  })
  return ctx.kit.settingsSection(
    { ...settingMark(foldersItem.id), title: () => heading(folders.get()), action: addButton(ctx) },
    reactView(
      <Rows items={folders} identify={folder => rowKey(ctx, folder)}>
        {folder => folderRow(ctx, menu, folder.get())}
      </Rows>,
    ),
    reactView(<Watch source={folders.map(list => list.length === 0)}>{empty => (empty ? emptyRows(ctx) : null)}</Watch>),
  )
}

export { foldersSection }
