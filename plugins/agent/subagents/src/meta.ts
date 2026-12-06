import type { ChildAgentRole } from '@sand/agents/contract'
import type { Conversation } from '@sand/engine/contract'
import type { AgentMeta } from '@sand/orchestrator/contract'

interface ChildAttribution {
  role: ChildAgentRole
  parent: string
  ancestors: string[]
  depth: number
}

interface MetaStore {
  (conversation: Conversation): AgentMeta | undefined
  set(id: string, meta: AgentMeta): void
  child(conversation: Conversation): ChildAttribution | undefined
  childById(id: string): ChildAttribution | undefined
  setChild(id: string, attribution: ChildAttribution): void
}

type Meta = MetaStore

const CHILD_ENTRY = 'agent-child'

function readMeta(conversation: Conversation): AgentMeta | undefined {
  return conversation.path().findLast(entry => entry.type === 'agent')?.data as AgentMeta | undefined
}

function readChild(conversation: Conversation): ChildAttribution | undefined {
  return conversation.path().findLast(entry => entry.type === CHILD_ENTRY)?.data as ChildAttribution | undefined
}

function createMeta(): MetaStore {
  const metas = new Map<string, AgentMeta>()
  const children = new Map<string, ChildAttribution>()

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

  get.child = conversation => {
    const cached = children.get(conversation.id)
    if (cached) return cached
    const found = readChild(conversation)
    if (found) children.set(conversation.id, found)
    return found
  }

  get.childById = id => children.get(id)

  get.setChild = (id, attribution) => {
    children.set(id, attribution)
  }

  return get
}

export { CHILD_ENTRY, createMeta }
export type { ChildAttribution, Meta, MetaStore }
