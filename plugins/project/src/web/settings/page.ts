import type { Pulse } from '@sand/reactive'
import { div } from '@vaakx-dev/vrui'
import type { ProjectsContext } from '../context'
import { foldersSection } from './folders'
import { rootsSection } from './roots'
import type { SavedFoldersStore } from './store'

function savedFoldersPage(ctx: ProjectsContext, store: SavedFoldersStore, changes: Pulse) {
  const menu = ctx.kit.contextMenu()
  return div({ class: 'flex flex-col gap-6' }, menu.view(), foldersSection(ctx, store, menu, changes), rootsSection(ctx, store, changes))
}

export { savedFoldersPage }
