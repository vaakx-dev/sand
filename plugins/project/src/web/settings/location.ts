import type { SavedFolder } from '@sand/folders/contract'
import type { ContextMenu } from '@sand/ui-kit/contract'
import { tildeHome } from '@sand/util'
import { div, span, stopThen } from '@vaakx-dev/vrui'
import type { ProjectsContext } from '../context'
import { locationSpec } from './specs'
import type { FolderLocation, SavedFoldersStore } from './store'

function locationMenu(ctx: ProjectsContext, store: SavedFoldersStore, menu: ContextMenu, folder: SavedFolder, location: FolderLocation) {
  const props = menu.target(() => locationSpec(ctx, store, folder, location))
  return { ...props, onPointerDown: stopThen(props.onPointerDown), onContextMenu: stopThen(props.onContextMenu) }
}

function pcLabel(ctx: ProjectsContext, location: FolderLocation, online: boolean) {
  if (ctx.pcs.list().length <= 1) return []
  return [ctx.kit.dot(online ? 'success' : 'neutral'), span({ class: 'shrink-0' }, ctx.pcs.name(location.device))]
}

function locationLine(ctx: ProjectsContext, store: SavedFoldersStore, menu: ContextMenu, folder: SavedFolder, location: FolderLocation) {
  const online = ctx.pcs.online(location.device)
  return div(
    { class: ['flex min-w-0 items-center gap-2', !online ? 'text-neutral-500' : ''], ...locationMenu(ctx, store, menu, folder, location) },
    ...pcLabel(ctx, location, online),
    span({ class: 'min-w-0 truncate', title: tildeHome(location.path) }, tildeHome(location.path)),
  )
}

export { locationLine }
