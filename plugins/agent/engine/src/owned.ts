import { type Session, sessions } from '@sand/chats/contract'
import { enrichTurnInfo } from './agent'
import type { EngineContext } from './context'
import { type AgentContext, type Conversation, turnChange, type TurnInfo, turnPending } from './contract'
import type { Holds } from './lifecycle/hold'
import type { Leases } from './lifecycle/lease'
import type { Stores } from './store'

type Change = (info: TurnInfo) => void
type Queued = (session: Session) => void

interface Announce {
  turn(id: string): void
  pending(session: Session): void
  watch(change: Change): () => void
  watchPending(queued: Queued): () => void
}

interface Owned {
  stores: Stores
  leases: Leases
  holds: Holds
  announce: Announce
  agentOf(conversation: Conversation): AgentContext
}

function createAnnounce(ctx: EngineContext, stores: Stores, agentOf: (conversation: Conversation) => AgentContext): Announce {
  const watchers = new Set<Change>()
  const pendingWatchers = new Set<Queued>()
  return {
    turn(id) {
      const stored = stores.turns.get(id)
      if (!stored) return
      const session = ctx.get(sessions)?.open(stored.session)
      const info = session ? enrichTurnInfo(stored, agentOf(session)) : stored
      ctx.emit(turnChange, info)
      for (const change of watchers) change(info)
    },
    pending(session) {
      ctx.emit(turnPending, session)
      for (const queued of pendingWatchers) queued(session)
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

export { createAnnounce }
export type { Announce, Owned }
