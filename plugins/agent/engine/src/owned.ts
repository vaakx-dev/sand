import { enrichTurnInfo } from './agent'
import type { AgentContext, Conversation, Conversations, TurnInfo } from './contract'
import type { Holds } from './lifecycle/hold'
import type { Leases } from './lifecycle/lease'
import type { Stores } from './store'

type Change = (info: TurnInfo) => void

type Queued<C extends Conversation> = (conversation: C) => void

export interface Announce<C extends Conversation> {
  turn(id: string): void
  pending(conversation: C): void
  watch(change: Change): () => void
  watchPending(queued: Queued<C>): () => void
}

export interface Owned<C extends Conversation> {
  conversations: Conversations<C>
  stores: Stores
  leases: Leases
  holds: Holds
  announce: Announce<C>
  agentOf(conversation: Conversation): AgentContext
}

export const createAnnounce = <C extends Conversation>(
  conversations: Conversations<C>,
  stores: Stores,
  agentOf: (conversation: Conversation) => AgentContext,
): Announce<C> => {
  const watchers = new Set<Change>()
  const pendingWatchers = new Set<Queued<C>>()
  return {
    turn(id) {
      const stored = stores.turns.get(conversations.owner, id)
      if (!stored) return
      const conversation = conversations.open(stored.conversation)
      const info = conversation ? enrichTurnInfo(stored, agentOf(conversation)) : stored
      conversations.changed?.(info)
      for (const change of watchers) change(info)
    },
    pending(conversation) {
      conversations.queued?.(conversation)
      for (const queued of pendingWatchers) queued(conversation)
    },
    watch(change) {
      watchers.add(change)
      return () => void watchers.delete(change)
    },
    watchPending(queued) {
      pendingWatchers.add(queued)
      return () => void pendingWatchers.delete(queued)
    },
  }
}
