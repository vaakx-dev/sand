import type { SavedFolder } from '@sand/folders/contract'
import type { ContextMenu } from '@sand/ui-kit/contract'
import { div } from '@vaakx-dev/vrui'
import type { ProjectsContext } from '../context'
import { locationLine } from './location'
import { folderSpec } from './specs'
import type { SavedFoldersStore } from './store'

function details(ctx: ProjectsContext, store: SavedFoldersStore, menu: ContextMenu, folder: SavedFolder) {
  return div(
    { class: 'flex min-w-0 flex-col' },
    ...store.locations(folder).map(location => locationLine(ctx, store, menu, folder, location)),
  )
}

function folderRow(ctx: ProjectsContext, store: SavedFoldersStore, menu: ContextMenu, folder: SavedFolder) {
  const { icon, settingsRow } = ctx.kit
  const spec = () => folderSpec(ctx, store, folder)
  return settingsRow(
    {
      ...menu.target(spec),
      lead: icon('folder', 'sm'),
      title: folder.name,
      detail: details(ctx, store, menu, folder),
    },
    menu.button(spec, { title: 'Folder actions' }),
  )
}

export { folderRow }
