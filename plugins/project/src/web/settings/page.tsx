import { slot, reactView } from '@sand/web-client/web/contract'
import type { Pulse } from '@sand/reactive'
import type { ProjectsContext } from '../context'
import { foldersSection } from './folders'
import { rootsSection } from './roots'

function savedFoldersPage(ctx: ProjectsContext, changes: Pulse) {
  const menu = ctx.kit.contextMenu()
  return reactView(
    <div className="flex flex-col gap-6">
      {slot(menu.view())}
      {slot(foldersSection(ctx, menu, changes))}
      {slot(rootsSection(ctx, changes))}
    </div>,
  )
}

export { savedFoldersPage }
