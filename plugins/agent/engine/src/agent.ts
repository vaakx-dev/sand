import type { AgentContext, AgentResolver, Conversation, TurnInfo } from './contract'

interface SessionLike {
  kind?: string
}

function fallbackContext(conversation: Conversation): AgentContext {
  const parent = conversation.parent ?? undefined
  const role = conversation.role ?? ((conversation as Conversation & SessionLike).kind === 'agent' ? 'sub' : 'thread')
  return { role, ...(parent && { parent }) }
}

function resolveAgentContext(conversation: Conversation, resolvers: readonly AgentResolver[]): AgentContext {
  for (let index = resolvers.length - 1; index >= 0; index--) {
    const resolved = resolvers[index]!(conversation)
    if (resolved) return resolved
  }
  return fallbackContext(conversation)
}

function enrichTurnInfo(info: TurnInfo, context: AgentContext): TurnInfo {
  return {
    ...info,
    role: context.role,
    ...(context.parent && { parent: context.parent }),
  }
}

export { enrichTurnInfo, resolveAgentContext }
