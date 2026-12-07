import { agents } from '@sand/agents/contract'
import type { ConversationRef } from '@sand/engine/contract'
import type { OrchestratorContext } from './context'
import type { Starters } from './starters'

const MAX_DEPTH = 32

function createHierarchy(ctx: OrchestratorContext, starters: Starters) {
  const parentOf = (conversation: ConversationRef): ConversationRef | undefined => {
    const parentId = ctx.get(agents)?.get(conversation.id)?.parent
    if (!parentId) return undefined
    const parent = ctx.sessions.open(parentId)
    return { owner: parent?.owner ?? 'thread', id: parentId }
  }

  const hasChildren = (conversation: ConversationRef): boolean =>
    (ctx.get(agents)?.children(conversation.id, 'internal').length ?? 0) > 0

  const parentThreadOf = (id: string): ConversationRef | undefined => {
    const parentId = ctx.sessions.open(id)?.parent
    const parent = parentId ? ctx.sessions.open(parentId) : undefined
    return parent ? { owner: parent.owner, id: parent.id } : starters.starterOf(id)
  }

  const actingOf = (conversation: ConversationRef): ConversationRef | undefined => {
    const seen = new Set<string>()
    let at: ConversationRef | undefined = conversation
    while (at?.owner === 'thread' && seen.size < MAX_DEPTH && !seen.has(at.id)) {
      seen.add(at.id)
      at = parentThreadOf(at.id)
    }
    return at && at.owner !== 'thread' ? at : undefined
  }

  return { parentOf, hasChildren, actingOf }
}

export { createHierarchy }
