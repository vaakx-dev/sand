import { type Entry, openCalls, type Session } from '@sand/chats/contract'
import type { OrchestratorContext } from './context'
import type { Live, LiveTurn, Working } from './contract'

const liveTurn = (ctx: OrchestratorContext, session: Session, entries: Entry[]): LiveTurn | undefined => {
  const turn = ctx.turns.current(session)
  if (turn?.status !== 'running' && turn?.status !== 'waiting') return undefined
  const calls = openCalls(entries.filter(entry => entry.turn === turn.id))
  return { status: turn.status, since: turn.started, tools: calls.map(({ call, at }) => ({ name: call.name, since: at })) }
}

const createLive =
  (ctx: OrchestratorContext, working: (starter: string) => Working) =>
  (session: Session, entries: Entry[]): Live | undefined => {
    const turn = liveTurn(ctx, session, entries)
    const { subagents, background } = working(session.id)
    if (!turn && !subagents.length && !background.length) return undefined
    return { ...(turn && { turn }), subagents: subagents.length, background: background.length }
  }

export { createLive }
