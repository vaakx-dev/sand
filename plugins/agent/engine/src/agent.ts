import type { AgentContext, AgentResolver, Conversation, ConversationRole, TurnInfo } from './contract'

interface ChildEntryData {
  role?: ConversationRole
  parent?: string
  depth?: number
  ancestors?: string[]
}

interface SessionLike {
  kind?: string
  parent?: string | null
}

const CHILD_ENTRY = 'agent-child'

function fromChildEntry(conversation: Conversation): AgentContext | undefined {
  const entry = conversation.path().findLast(item => item.type === CHILD_ENTRY)
  if (!entry || typeof entry.data !== 'object' || entry.data === null) return undefined
  const data = entry.data as ChildEntryData
  if (data.role !== 'internal' && data.role !== 'sub') return undefined
  return {
    role: data.role,
    ...(data.parent && { parent: data.parent }),
    ...(data.depth !== undefined && { depth: data.depth }),
    ...(data.ancestors && { ancestors: data.ancestors }),
  }
}

function fromSessionShape(conversation: Conversation): AgentContext | undefined {
  const shaped = conversation as Conversation & SessionLike
  if (shaped.kind !== 'agent') return undefined
  return { role: 'sub', ...(shaped.parent && { parent: shaped.parent }) }
}

function fallbackContext(conversation: Conversation): AgentContext {
  const parent = conversation.parent ?? undefined
  if (conversation.role) return { role: conversation.role, ...(parent && { parent }) }
  const entry = fromChildEntry(conversation)
  if (entry) return entry
  const session = fromSessionShape(conversation)
  if (session) return session
  return { role: conversation.owner, ...(parent && { parent }) }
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
