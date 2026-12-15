import type { Pulse } from '@sand/reactive'
import type { ProjectsContext } from '../context'
import { foldersSection } from './folders'
import { rootsSection } from './roots'

function savedFoldersPage(ctx: ProjectsContext, changes: Pulse) {
  const menu = ctx.kit.contextMenu()
  return (
    <div className="flex flex-col gap-6">
      {menu.view()}
      {foldersSection(ctx, menu, changes)}
      {rootsSection(ctx, changes)}
    </div>
  )
}

export { savedFoldersPage }
