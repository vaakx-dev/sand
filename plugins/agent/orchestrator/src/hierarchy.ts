import { agents, isPersistent } from '@sand/agents/contract'
import type { OrchestratorContext } from './context'
import type { Starters } from './starters'

const MAX_DEPTH = 32

function createHierarchy(ctx: OrchestratorContext, starters: Starters) {
  const parentOf = (id: string): string | undefined => ctx.get(agents)?.get(id)?.parent

  const hasChildren = (id: string): boolean => (ctx.get(agents)?.children(id, 'internal').length ?? 0) > 0

  const parentThreadOf = (id: string): string | undefined => ctx.sessions.open(id)?.parent ?? starters.starterOf(id)?.id

  const isMember = (id: string): boolean => {
    const role = ctx.get(agents)?.get(id)?.role
    return role !== undefined && isPersistent(role)
  }

  const actingOf = (id: string): string | undefined => {
    const seen = new Set<string>()
    let at: string | undefined = id
    while (at && !isMember(at) && seen.size < MAX_DEPTH && !seen.has(at)) {
      seen.add(at)
      at = parentThreadOf(at)
    }
    return at && isMember(at) ? at : undefined
  }

  return { parentOf, hasChildren, actingOf }
}

export { createHierarchy }
