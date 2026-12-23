import type { Conversation } from '@sand/engine/contract'
import type { AgentMeta } from './contract'

interface MetaStore {
  (conversation: Conversation): AgentMeta | undefined
  set(id: string, meta: AgentMeta): void
}

function readMeta(conversation: Conversation): AgentMeta | undefined {
  const entry = conversation.latest ? conversation.latest('agent') : conversation.path().findLast(entry => entry.type === 'agent')
  return entry?.data as AgentMeta | undefined
}

function createMeta(): MetaStore {
  const metas = new Map<string, AgentMeta>()

  const get = ((conversation: Conversation) => {
    const cached = metas.get(conversation.id)
    if (cached) return cached
    const found = readMeta(conversation)
    if (found) metas.set(conversation.id, found)
    return found
  }) as MetaStore

  get.set = (id, meta) => {
    metas.set(id, meta)
  }

  return get
}

export { createMeta }
export type { MetaStore }
