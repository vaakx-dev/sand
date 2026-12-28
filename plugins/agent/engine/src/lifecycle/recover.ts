import { type Entry, errorResult, type Message, type Session, sessions, type ToolCallBlock, turnCalls, unrecorded } from '@sand/chats/contract'
import { phase } from '@sand/ledger/contract'
import { providerThreads } from '@sand/provider-threads/contract'
import { enrichTurnInfo } from '../agent'
import type { EngineContext } from '../context'
import { type TurnEnding, turnLost } from '../contract'
import type { Owned } from '../owned'
import type { Stale } from '../store/turns'
import type { Drive } from './run'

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
  const settle = (session: Session, stale: Stale, entries: Entry[], rerun: (call: ToolCallBlock) => boolean, history = turnCalls(entries)) => {
    const calls = history.open.map(item => item.call)
    for (const call of calls)
      if (!rerun(call)) session.append('message', { role: 'user', content: [interrupted(call, stale.outputs[call.id])] }, { turn: stale.id })
    return { calls, replied: !calls.length && messages(entries).at(-1)?.role === 'assistant' }
  }

  const lose = (stale: Stale, session: Session | undefined, head: string | null | undefined, entries: Entry[]) => {
    const lost = ctx.ledger.tx(() => {
      if (!stores.turns.lose(stale.id)) return false
      if (stale.thread) ctx.get(providerThreads)?.abandon(stale.thread)
      if (!session) return true
      const current = session.head === head ? entries : session.path(stale.id, stale.prompt)
      if (stale.partial) session.append('message', stale.partial, { turn: stale.id })
      settle(session, stale, current, () => false)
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

  const resume = (stale: Stale, priority: boolean) => {
    const session = ctx.get(sessions)?.open(stale.session)
    const head = session?.head
    const entries = session?.path(stale.id, stale.prompt) ?? []
    if (!session || (!stale.handed && stale.recoveries >= mostRecoveries)) return lose(stale, session, head, entries)
    const history = turnCalls(entries)
    if (history.batch.conflicts.size) return lose(stale, session, head, entries)
    const resumed = ctx.ledger.tx(() => {
      if (session.head !== head) return null
      const info = stores.turns.adopt(stale.id, leases.holder, leases.until())
      if (!info) return undefined
      const rerun = rerunnable(session)
      const { calls, replied } = settle(session, stale, entries, rerun, history)
      if (stale.thread && !stale.handed && !calls.length && !replied) ctx.get(providerThreads)?.abandon(stale.thread)
      const callIds = new Set(history.batch.ids)
      return { session, info, callIds, calls: calls.filter(rerun), replied }
    })
    if (resumed === null) return
    if (!resumed) return lose(stale, session, head, entries)
    drive.start({ ...resumed, priority })
  }

  const queued = new Set<string>()
  const requested = new Set<string>()
  let draining: Promise<void> | undefined

  function recoverOne(id: string) {
    queued.delete(id)
    const priority = requested.delete(id)
    const finish = phase('turn.recover')
    try {
      const stale = stores.turns.stale(id, leases.holder)
      if (stale) resume(stale, priority)
    } finally {
      finish()
    }
  }

  async function drain() {
    while (running() && queued.size) {
      const next = requested.size ? requested : queued
      try {
        recoverOne(next.values().next().value!)
      } catch (error) {
        ctx.report(error)
      }
      if (queued.size) await new Promise<void>(resolve => setImmediate(resolve))
    }
  }

  return (released?: ReadonlySet<string>) => {
    if (!running()) return
    const finish = phase('turn.sweep')
    const expired = stores.turns.expired(leases.holder)
    let immediate: string | undefined
    for (const row of expired) {
      if (released?.has(row.conversation)) {
        requested.add(row.id)
        if (released.size === 1) immediate = row.id
      } else if (row.handed && Date.now() - row.lease < handoverGraceMs) continue
      queued.add(row.id)
    }
    finish(expired.length)
    if (immediate) recoverOne(immediate)
    if (queued.size && !draining) {
      draining = Promise.resolve()
      draining = drain().finally(() => { draining = undefined })
    }
    return draining
  }
}

export { createRecovery }
export type { RecoveryDeps }
