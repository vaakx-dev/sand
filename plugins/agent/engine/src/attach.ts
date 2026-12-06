import { type AgentContext, type Conversation, type Conversations, conversationStop, type Interruption, type Runner } from './contract'
import type { EngineContext } from './context'
import { createDispatch } from './lifecycle/dispatch'
import { createHolds } from './lifecycle/hold'
import type { Leases } from './lifecycle/lease'
import { createRecovery } from './lifecycle/recover'
import { createDriver } from './lifecycle/run'
import { createSend } from './lifecycle/send'
import { createOpener } from './lifecycle/start'
import { createFollow, createWait } from './lifecycle/wait'
import { createAnnounce, type Owned } from './owned'
import type { Stores } from './store'

export interface Shared {
  stores: Stores
  leases: Leases
  maxSteps: number
  ready(): boolean
  running(): boolean
  agentOf(conversation: Conversation): AgentContext
}

export interface Attached<C extends Conversation> {
  runner: Runner<C>
  stop(id: string, interruption: Interruption): boolean
  sweep(): void
  recover(released?: ReadonlySet<string>): void
}

export const attachConversations = <C extends Conversation>(
  ctx: EngineContext,
  { stores, leases, maxSteps, ready, running, agentOf }: Shared,
  conversations: Conversations<C>,
  detach: () => void,
): Attached<C> => {
  const { owner } = conversations
  const owned: Owned<C> = { conversations, stores, leases, holds: createHolds(ctx), announce: createAnnounce(conversations, stores, agentOf), agentOf }
  const { announce } = owned
  const opener = createOpener(ctx, owned)
  const drive = createDriver(ctx, owned, { maxSteps, ended: conversation => dispatch(conversation).catch(error => ctx.report(error)) })
  const dispatch = createDispatch(ctx, owned, { opener, drive, running })
  const recover = createRecovery(ctx, owned, { drive, running })

  const halt = (conversation: C, interruption?: Interruption) => {
    const current = stores.turns.current(conversation)
    if (current) leases.interrupt(current.id, interruption)
    ctx.emit(conversationStop, conversation, interruption)
    return current !== undefined
  }

  const stop = (id: string, interruption: Interruption) => {
    const conversation = conversations.open(id)
    return conversation ? halt(conversation, interruption) : false
  }

  const runner: Runner<C> = {
    send: createSend(ctx, owned, { opener, drive, dispatch, recover, ready }),
    async run(conversation, prompt, { origin = 'user', signal } = {}) {
      const opening = await opener.prepare(conversation, { prompt, origin, fresh: false })
      const started = ctx.ledger.tx(() => {
        if (stores.turns.current(conversation)) throw new Error('A turn is already running in this conversation')
        return opener.open(opening)
      })
      const { result, failure } = await drive.run(started, signal)
      if (failure) throw failure.error
      return result
    },
    interrupt(conversation, turn) {
      if (turn && turn !== stores.turns.current(conversation)?.id) return false
      return halt(conversation)
    },
    current: conversation => stores.turns.current(conversation),
    get: id => stores.turns.get(owner, id),
    list: (conversation, before, limit) => stores.turns.list(conversation, before, limit),
    live: () => stores.turns.live(owner),
    wait: createWait(owned),
    follow: createFollow(owned),
    pending: conversation => stores.pending.list(conversation),
    withdraw(conversation, pending) {
      if (!stores.pending.remove(conversation, pending)) return false
      announce.pending(conversation)
      return true
    },
    hold(conversation, pending, held) {
      if (!stores.pending.hold(conversation, pending, held)) return false
      announce.pending(conversation)
      if (!held) dispatch(conversation).catch(error => ctx.report(error))
      return true
    },
    forget(id) {
      const conversation = { owner, id }
      stores.turns.remove(conversation)
      stores.pending.clear(conversation)
      stores.receipts.clear(conversation)
    },
    detach,
  }

  const sweep = () => {
    recover()
    for (const id of stores.pending.waiting(owner)) {
      const conversation = conversations.open(id)
      if (conversation) dispatch(conversation).catch(error => ctx.report(error))
    }
  }

  return { runner, stop, sweep, recover }
}
