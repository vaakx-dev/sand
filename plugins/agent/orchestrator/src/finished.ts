import { agentNotify, agentRemove } from '@sand/agents/contract'
import { type Session, sessionRemove } from '@sand/chats/contract'
import type { ConversationRef } from '@sand/engine/contract'
import { server } from '@sand/server/contract'
import { turnEnd, type TurnInfo, turnLost, type TurnResult, turnStart } from '@sand/turns-contract/contract'
import { carrying } from '@sand/usage-resume/contract'
import type { Callbacks, TurnCallback } from './callbacks'
import type { OrchestratorContext } from './context'
import { type Finish, type Report, reportOf, type Starter, threadReported } from './contract'
import type { Outbox } from './outbox'
import type { Owners } from './owners'
import type { Waits } from './waits'

interface Reporting {
  callbacks: Callbacks
  waits: Waits
  owners: Owners
  stopped: Set<string>
  answered: Set<string>
  outbox: Outbox
}

interface Delivery {
  thread: string
  text: string
  clientRequestId: string
  quiet: boolean
  wasAnswered: boolean
}

function reportFor(session: Session, result: TurnResult, info: TurnInfo): Report {
  return {
    thread: session.id,
    label: session.title || 'Untitled thread',
    status: info.status,
    at: info.ended ?? Date.now(),
    result: result.error ?? result.text,
  }
}

function reportFinished(ctx: OrchestratorContext, { callbacks, waits, owners, stopped, answered, outbox }: Reporting) {
  const archived = ({ id }: ConversationRef) => Boolean(ctx.sessions.open(id)?.archived)

  const carriedOn = (result: TurnResult, info: TurnInfo) => Boolean(ctx.get(carrying)?.continues(result, info.selection))

  const targetOf = (id: string): Starter => {
    const target = ctx.sessions.open(id)
    return { owner: target?.owner ?? 'thread', id }
  }

  const tell = async ({ to, thread, text, clientRequestId, asks }: Finish) => {
    if (asks) return void (await owners.deliver(to, { text, clientRequestId, asks }))
    const quiet = stopped.delete(thread)
    if (answered.delete(clientRequestId) || archived(to) || waits.has(to, thread)) return
    await (quiet ? owners.record(to, text) : owners.deliver(to, { text, clientRequestId }))
  }

  const tellAway = (pc: string, finish: Finish) => {
    outbox.put(pc, finish)
    ctx.get(server)?.broadcast(threadReported, finish.thread)
  }

  const deliverCallback = async (row: TurnCallback, { thread, text, clientRequestId, quiet, wasAnswered }: Delivery) => {
    const to: ConversationRef = { owner: row.target.owner, id: row.target.id }
    if (row.target.pc) {
      tellAway(row.target.pc, { to, thread, text, clientRequestId })
      callbacks.remove(row.requestId, row.target.id)
      return
    }
    if (wasAnswered || archived(to) || waits.has(to, thread)) {
      callbacks.remove(row.requestId, row.target.id)
      return
    }
    await (quiet ? owners.record(to, text) : owners.deliver(to, { text, clientRequestId }))
    callbacks.remove(row.requestId, row.target.id)
  }

  ctx.on(agentNotify, ({ requestId, thread, targets, turn }) => {
    callbacks.register(requestId, thread, targets.map(targetOf), turn)
  })

  ctx.on(turnStart, (session, _prompt, info) => {
    if (info.pending) callbacks.bindTurn(session.id, info.pending, info.id)
  })

  ctx.on(turnEnd, (session, result, info) => {
    if (carriedOn(result, info)) return void stopped.delete(session.id)
    const quiet = stopped.delete(session.id)
    const rows = callbacks.forTurn(session.id, info.id)
    if (!rows.length) return

    const report = reportFor(session, result, info)
    const text = reportOf(report)
    const clientRequestId = `${session.id}@${info.id}`
    const wasAnswered = answered.delete(clientRequestId)
    const delivery: Delivery = { thread: session.id, text, clientRequestId, quiet, wasAnswered }

    for (const row of rows) {
      void deliverCallback(row, delivery).catch(error => ctx.report(error))
    }
  })

  ctx.on(turnLost, (session, info) => {
    stopped.delete(session.id)
    callbacks.removeTurn(session.id, info.id)
  })

  ctx.on(sessionRemove, id => callbacks.removeThread(id))
  ctx.on(agentRemove, id => callbacks.removeThread(id))

  return tell
}

export { reportFinished }
