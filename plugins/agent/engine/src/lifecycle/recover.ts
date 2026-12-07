import { type Entry, errorResult, type Message, openCalls, type Session, sessions, type ToolCallBlock, unrecorded } from '@sand/chats/contract'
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
  const settle = (session: Session, stale: Stale, rerun: (call: ToolCallBlock) => boolean) => {
    const entries = session.path().filter(entry => entry.turn === stale.id)
    const calls = openCalls(entries).map(open => open.call)
    for (const call of calls)
      if (!rerun(call)) session.append('message', { role: 'user', content: [interrupted(call, stale.outputs[call.id])] }, { turn: stale.id })
    return { calls, replied: !calls.length && messages(entries).at(-1)?.role === 'assistant' }
  }

  const lose = (stale: Stale) => {
    const session = ctx.get(sessions)?.open(stale.session)
    const lost = ctx.ledger.tx(() => {
      if (!stores.turns.lose(stale.id)) return false
      if (stale.thread) ctx.get(providerThreads)?.abandon(stale.thread)
      if (!session) return true
      if (stale.partial) session.append('message', stale.partial, { turn: stale.id })
      settle(session, stale, () => false)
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
    if (!session || (!stale.handed && stale.recoveries >= mostRecoveries)) return lose(stale)
    const resumed = ctx.ledger.tx(() => {
      const info = stores.turns.adopt(stale.id, leases.holder, leases.until())
      if (!info) return undefined
      const rerun = rerunnable(session)
      const { calls, replied } = settle(session, stale, rerun)
      if (stale.thread && !stale.handed && !calls.length && !replied) ctx.get(providerThreads)?.abandon(stale.thread)
      return { session, info, calls: calls.filter(rerun), replied }
    })
    if (!resumed) return lose(stale)
    drive.start(resumed)
  }

  const due = (released: ReadonlySet<string>) => (stale: Stale) =>
    !stale.handed || released.has(stale.session) || Date.now() - stale.handed.at >= handoverGraceMs

  return (released: ReadonlySet<string> = new Set()) => {
    if (running()) stores.turns.expired(leases.holder).filter(due(released)).forEach(resume)
  }
}

export { createRecovery }
export type { RecoveryDeps }
