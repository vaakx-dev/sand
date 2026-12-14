import { menuTarget, slot, reactView } from '@sand/web-client/web/contract'
import type { SavedFolder } from '@sand/folders/contract'
import type { ContextMenu } from '@sand/ui-kit/contract'
import { tildeHome } from '@sand/util'
import type { FolderLocation } from '@sand/web-client/contract'
import type { ProjectsContext } from '../context'
import { locationSpec } from './specs'

function locationMenu(ctx: ProjectsContext, menu: ContextMenu, folder: SavedFolder, location: FolderLocation) {
  const props = menu.target(() => locationSpec(ctx, folder, location))
  return menuTarget(props, true)
}

function pcLabel(ctx: ProjectsContext, location: FolderLocation, online: boolean) {
  if (ctx.pcs.list().length <= 1) return []
  return [ctx.kit.dot(online ? 'success' : 'neutral'), reactView(<span className="shrink-0">{slot(ctx.pcs.name(location.device))}</span>)]
}

function locationLine(ctx: ProjectsContext, menu: ContextMenu, folder: SavedFolder, location: FolderLocation) {
  const online = ctx.pcs.online(location.device)
  return reactView(
    <div
      className={['flex min-w-0 items-center gap-2', !online ? 'text-neutral-500' : ''].filter(Boolean).join(' ')}
      ref={locationMenu(ctx, menu, folder, location)}
    >
      {slot(pcLabel(ctx, location, online))}
      <span className="min-w-0 truncate" title={tildeHome(location.path)}>
        {tildeHome(location.path)}
      </span>
    </div>,
  )
}

export { locationLine }
