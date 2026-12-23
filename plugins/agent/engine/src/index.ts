import { type Session, sessionArchive, sessionBusy, sessionRemove, sessions } from '@sand/chats/contract'
import { runtimeDrain, runtimeRelease } from '@sand/host-runtimes/contract'
import { phase } from '@sand/ledger/contract'
import { providerThreads } from '@sand/provider-threads/contract'
import { needs } from '@sand/tools/contract'
import { definePlugin } from 'drydock'
import { resolveAgentContext } from './agent'
import { sessionBrief } from './brief'
import { inject } from './context'
import { type AgentResolver, type Conversation, conversationStop, entryViews, type Interruption, turns, type Turns } from './contract'
import { createDispatch } from './lifecycle/dispatch'
import { createHolds } from './lifecycle/hold'
import { createLeases } from './lifecycle/lease'
import { observeExternalTurns } from './lifecycle/observe'
import { createRecovery } from './lifecycle/recover'
import { createDriver } from './lifecycle/run'
import { createSend } from './lifecycle/send'
import { createOpener } from './lifecycle/start'
import { createFollow, createWait } from './lifecycle/wait'
import { createAnnounce, type Owned } from './owned'
import { finalReply } from './reply'
import { serveTurns } from './serve'
import { openStores } from './store'
import { createViews } from './views'

const DISPATCH_EVERY_MS = 2_000
const RECOVER_EVERY_MS = 30_000
const PRUNE_EVERY_MS = 60 * 60 * 1000

export default definePlugin({
  name: 'engine',
  description: 'Runs the turns of every chat: the model replies, the tools it calls run, and it repeats until it is done',
  inject,
  apply(ctx) {
    const booted = phase('boot.engine')
    ctx.provide(entryViews, createViews())
    const stores = openStores(ctx.ledger)
    const leases = createLeases(ctx, stores.turns)
    const resolvers: AgentResolver[] = []
    const agentOf = (conversation: Conversation) => resolveAgentContext(conversation, resolvers)
    const dispatches = ctx.cli.place === 'runtime'
    let draining = false
    let settled = false
    const ready = () => settled && !draining
    const running = () => dispatches && ready()

    const owned: Owned = {
      stores,
      leases,
      holds: createHolds(ctx),
      announce: createAnnounce(ctx, stores, agentOf),
      agentOf,
    }
    const { announce } = owned
    const opener = createOpener(ctx, owned)
    const drive = createDriver(ctx, owned, { ended: session => dispatch(session).catch(error => ctx.report(error)) })
    const dispatch = createDispatch(ctx, owned, { opener, drive, running })
    const recover = createRecovery(ctx, owned, { drive, running })
    ctx.effect(() => () => { draining = true })

    const halt = (session: Session, interruption?: Interruption) => {
      const current = stores.turns.current(session.id, true)
      if (current) leases.interrupt(current.id, interruption)
      ctx.emit(conversationStop, session, interruption)
      return current !== undefined
    }

    const open = (id: string) => ctx.get(sessions)?.open(id)

    const observe = observeExternalTurns(ctx, owned)
    const reconcile = (released?: ReadonlySet<string>) => {
      recover(released)
      observe()
    }

    const sweep = () => {
      const finish = phase('lease.sweep')
      reconcile()
      const waiting = stores.pending.waiting()
      for (const id of waiting) {
        const session = open(id)
        if (session) dispatch(session).catch(error => ctx.report(error))
      }
      finish(waiting.length)
    }

    const every = (ms: number, run: () => void) =>
      ctx.effect(() => {
        const timer = setInterval(run, ms)
        return () => clearInterval(timer)
      })

    const service: Turns = {
      send: createSend(ctx, owned, { opener, drive, dispatch, recover, ready }),
      async run(session, prompt, { origin = 'user', signal } = {}) {
        const opening = await opener.prepare(session, { prompt, origin, fresh: false })
        const started = ctx.ledger.tx(() => {
          if (stores.turns.current(session.id, true)) throw new Error('A turn is already running in this conversation')
          return opener.open(opening)
        })
        const { result, failure } = await drive.run(started, signal)
        if (failure) throw failure.error
        return result
      },
      interrupt(session, turn) {
        if (turn && turn !== stores.turns.current(session.id, true)?.id) return false
        return halt(session)
      },
      stop(id, interruption) {
        const session = open(id)
        return session ? halt(session, interruption) : false
      },
      open,
      current: session => stores.turns.current(session.id),
      get: id => stores.turns.get(id),
      list: (session, before, limit) => stores.turns.list(session.id, before, limit),
      live: () => stores.turns.live(),
      wait: createWait(owned),
      follow: createFollow(owned),
      reply(session, turn) {
        const info = stores.turns.get(turn)
        return info?.ended === undefined ? undefined : finalReply(session, info)
      },
      pending: session => stores.pending.list(session.id),
      withdraw(session, pending) {
        if (!stores.pending.remove(session.id, pending)) return false
        announce.pending(session)
        return true
      },
      hold(session, pending, held) {
        if (!stores.pending.hold(session.id, pending, held)) return false
        announce.pending(session)
        if (!held) dispatch(session).catch(error => ctx.report(error))
        return true
      },
      resolveAgent(resolver) {
        resolvers.push(resolver)
        return () => {
          const index = resolvers.indexOf(resolver)
          if (index >= 0) resolvers.splice(index, 1)
        }
      },
      agentOf,
    }

    ctx.watch(providerThreads, found => (found ? found.brief(sessionBrief(ctx)) : undefined))
    ctx.effect(() => ctx.tools.offer(() => needs))
    ctx.on(sessionRemove, id => {
      stores.turns.remove(id)
      stores.pending.clear(id)
      stores.receipts.clear(id)
      ctx.get(providerThreads)?.forget(id)
    })
    ctx.on(sessionBusy, session => stores.turns.current(session.id, true) !== undefined)
    ctx.on(sessionArchive, session => ctx.get(providerThreads)?.release(session.id))

    if (dispatches) {
      ctx.on(runtimeDrain, () => {
        draining = true
        leases.leave()
      })
      ctx.on(runtimeRelease, ids => {
        const released = new Set(ids)
        setTimeout(() => reconcile(released))
      })
      every(DISPATCH_EVERY_MS, sweep)
    }
    every(RECOVER_EVERY_MS, () => recover())
    void ctx.settled().then(() => {
      settled = true
      sweep()
    })
    stores.receipts.prune()
    every(PRUNE_EVERY_MS, stores.receipts.prune)
    ctx.provide(turns, service)
    serveTurns(ctx, service, () => stores.turns.live())
    booted()
  },
})
