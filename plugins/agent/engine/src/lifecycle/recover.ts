import { type Entry, errorResult, type Message, openCalls, type Session, sessions, type ToolCallBlock, unrecorded } from '@sand/chats/contract'
import { phase } from '@sand/ledger/contract'
import { providerThreads } from '@sand/provider-threads/contract'
import { enrichTurnInfo } from '../agent'
import type { EngineContext } from '../context'
import { type TurnEnding, turnLost } from '../contract'
import type { Owned } from '../owned'
import type { Stale } from '../store/turns'
import type { Drive } from './run'

const MAX_RESUMING = 4
const mostRecoveries = 3
const handoverGraceMs = 5_000

interface RecoveryDeps {
  drive: Drive
  running(): boolean
}

const messages = (entries: Entry[]) => entries.flatMap(entry => (entry.type === 'message' ? [entry.data as Message] : []))

const interrupted = (call: ToolCallBlock, output: string | undefined) =>
  errorResult(call, output ? `${unrecorded}\n\nIts last output:\n${output}` : unrecorded)

function createRecovery(ctx: EngineContext, { stores, leases, announce, agentOf }: Owned, { drive, running }: RecoveryDeps) {
  const settle = (session: Session, stale: Stale, entries: Entry[], rerun: (call: ToolCallBlock) => boolean) => {
    const calls = openCalls(entries).map(open => open.call)
    for (const call of calls)
      if (!rerun(call)) session.append('message', { role: 'user', content: [interrupted(call, stale.outputs[call.id])] }, { turn: stale.id })
    return { calls, replied: !calls.length && messages(entries).at(-1)?.role === 'assistant' }
  }

  const lose = (stale: Stale, session: Session | undefined, entries: Entry[]) => {
    const lost = ctx.ledger.tx(() => {
      if (!stores.turns.lose(stale.id)) return false
      if (stale.thread) ctx.get(providerThreads)?.abandon(stale.thread)
      if (!session) return true
      if (stale.partial) session.append('message', stale.partial, { turn: stale.id })
      settle(session, stale, entries, () => false)
      session.append('turn-ending', { stopReason: 'lost' } satisfies TurnEnding, { turn: stale.id })
      stores.pending.settle(session.id, 'user')
      return true
    })
    if (!lost || !session) return
    ctx.get(sessions)?.update(session.id, { seen: false })
    const info = stores.turns.get(stale.id)
    if (info) ctx.emit(turnLost, session, enrichTurnInfo(info, agentOf(session)))
    announce.turn(stale.id)
    announce.pending(session)
  }

  const rerunnable = (session: Session) => {
    const secrets = ctx.tools.secrets()
    return (call: ToolCallBlock) => ctx.tools.effect(call, session) === 'read' && !secrets.has(call.name)
  }

  const resume = (stale: Stale) => {
    const session = ctx.get(sessions)?.open(stale.session)
    const head = session?.head
    const entries = session?.path(stale.id, stale.prompt) ?? []
    if (!session || (!stale.handed && stale.recoveries >= mostRecoveries)) return lose(stale, session, entries)
    const resumed = ctx.ledger.tx(() => {
      if (session.head !== head) return null
      const info = stores.turns.adopt(stale.id, leases.holder, leases.until())
      if (!info) return undefined
      const rerun = rerunnable(session)
      const { calls, replied } = settle(session, stale, entries, rerun)
      if (stale.thread && !stale.handed && !calls.length && !replied) ctx.get(providerThreads)?.abandon(stale.thread)
      return { session, info, calls: calls.filter(rerun), replied }
    })
    if (resumed === null) return
    if (!resumed) return lose(stale, session, entries)
    return drive.start(resumed)
  }

  const queued = new Set<string>()
  const active = new Set<Promise<void>>()
  let draining: Promise<void> | undefined

  async function drain() {
    while (running() && queued.size) {
      if (active.size >= MAX_RESUMING) await Promise.race(active)
      if (!running()) break
      const id = queued.values().next().value!
      queued.delete(id)
      const finish = phase('turn.recover')
      try {
        const stale = stores.turns.stale(id, leases.holder)
        const driven = stale && resume(stale)
        if (driven) {
          active.add(driven)
          void driven.finally(() => active.delete(driven))
        }
      } catch (error) {
        ctx.report(error)
      } finally {
        finish()
      }
      if (queued.size) await new Promise<void>(resolve => setImmediate(resolve))
    }
  }

  return (released?: ReadonlySet<string>) => {
    if (!running()) return
    const finish = phase('turn.sweep')
    const expired = stores.turns.expired(leases.holder)
    for (const row of expired) {
      if (!row.handed || released?.has(row.conversation) || Date.now() - row.lease >= handoverGraceMs) queued.add(row.id)
    }
    finish(expired.length)
    if (queued.size && !draining) {
      draining = Promise.resolve()
      draining = drain().finally(() => { draining = undefined })
    }
    return draining
  }
}

export { createRecovery }
export type { RecoveryDeps }
