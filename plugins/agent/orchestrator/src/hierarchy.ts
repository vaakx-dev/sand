import type { Sessions } from '@sand/chats/contract'
import type { ConversationRef } from '@sand/engine/contract'
import type { Dispose } from 'drydock'
import type { Hierarchy } from './contract'
import type { Starters } from './starters'

const MAX_DEPTH = 32

const createHierarchy = (sessions: Sessions, starters: Starters) => {
  const providers = new Set<Hierarchy>()

  const register = (provider: Hierarchy): Dispose => {
    providers.add(provider)
    return () => void providers.delete(provider)
  }

  const parentOf = (conversation: ConversationRef): ConversationRef | undefined => {
    for (const provider of providers) {
      const parent = provider.parentOf?.(conversation)
      if (parent) return parent
    }
    return undefined
  }

  const hasChildren = (conversation: ConversationRef): boolean => {
    for (const provider of providers) {
      if (provider.hasChildren?.(conversation)) return true
    }
    return false
  }

  const parentThreadOf = (id: string): ConversationRef | undefined => {
    const parentId = sessions.open(id)?.parent
    const parent = parentId ? sessions.open(parentId) : undefined
    return parent ? { owner: parent.owner, id: parent.id } : starters.starterOf(id)
  }

  const derivedActingOf = (conversation: ConversationRef): ConversationRef | undefined => {
    const seen = new Set<string>()
    let at: ConversationRef | undefined = conversation
    while (at?.owner === 'thread' && seen.size < MAX_DEPTH && !seen.has(at.id)) {
      seen.add(at.id)
      at = parentThreadOf(at.id)
    }
    return at && at.owner !== 'thread' ? at : undefined
  }

  const actingOf = (conversation: ConversationRef): ConversationRef | undefined => {
    for (const provider of providers) {
      const acting = provider.actingOf?.(conversation)
      if (acting) return acting
    }
    return derivedActingOf(conversation)
  }

  return { register, parentOf, hasChildren, actingOf }
}

export { createHierarchy }
