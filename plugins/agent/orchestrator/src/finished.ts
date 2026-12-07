import { agentChange, agentRemove, agents, stopsWork } from '@sand/agents/contract'
import { type Message, notificationText, type Session, sessionRemove, threadLinkNote } from '@sand/chats/contract'
import type { ConversationRef } from '@sand/engine/contract'
import { server } from '@sand/server/contract'
import { turnEnd, type TurnInfo, turnLost, type TurnResult, turnStart } from '@sand/turns-contract/contract'
import { carrying } from '@sand/usage-resume/contract'
import type { Assignment, Assignments, BatchResult } from './assignments'
import type { OrchestratorContext } from './context'
import { type Finish, type Report, reportOf, type Starter, threadReported } from './contract'
import type { Outbox } from './outbox'
import type { Owners } from './owners'
import type { Starters } from './starters'
import { threadStatus } from './state'
import type { Waits } from './waits'

interface Reporting {
  starters: Starters
  assignments: Assignments
  waits: Waits
  owners: Owners
  stopped: Set<string>
  answered: Set<string>
  outbox: Outbox
}

interface ParentBatch {
  parent: ConversationRef
  members: Set<string>
  active: Set<string>
  results: Map<string, BatchResult>
}

type TurnTrigger =
  | { kind: 'user' }
  | { kind: 'parent'; parent: Starter }
  | { kind: 'peer'; peer: ConversationRef; batchParent?: ConversationRef }
  | { kind: 'batch-followup'; parent: ConversationRef }

const outcomeOf = (status: Report['status']) => (status === 'completed' ? 'done' : status === 'interrupted' ? 'cancelled' : 'failed')

const reportFor = (session: Session, result: TurnResult, info: TurnInfo): Report => ({
  thread: session.id,
  label: session.title || 'Untitled thread',
  status: info.status,
  at: info.ended ?? Date.now(),
  result: result.error ?? result.text,
})

const batchNotice = (reports: Report[]) => {
  if (reports.length === 1) return reportOf(reports[0]!)
  const sections = reports.map(report =>
    [`### ${report.label} (${outcomeOf(report.status)})`, threadLinkNote(report.thread, report.label), report.result].filter(Boolean).join('\n'),
  )
  const failed = reports.some(report => report.status !== 'completed')
  return notificationText({
    from: 'batch',
    id: reports.map(report => report.thread).join(','),
    kind: 'batch',
    label: `${reports.length} child agents finished`,
    status: failed ? 'failed' : 'done',
    at: Math.max(...reports.map(report => report.at)),
    result: sections.join('\n\n'),
  })
}

const senderOf = (prompt: Message): string | undefined => {
  for (const block of prompt.content) {
    if (block.type !== 'context') continue
    for (const record of block.records) {
      if (record.data?.sent === true && typeof record.data.id === 'string') return record.data.id
    }
  }
  return undefined
}

const lastSenderOf = (session: Session): string | undefined => {
  const path = session.path?.()
  if (!path) return undefined
  for (let index = path.length - 1; index >= 0; index--) {
    const entry = path[index]!
    if (entry.type !== 'message') continue
    const message = entry.data as Message
    if (message.role === 'user') return senderOf(message)
  }
  return undefined
}

export const runningSubagents = (ctx: OrchestratorContext, session: Session) =>
  ctx.sessions.children(session.id).some(child => threadStatus(ctx, ctx.sessions.require(child.id)) === 'running')

export const reportFinished = (ctx: OrchestratorContext, { starters, assignments, waits, owners, stopped, answered, outbox }: Reporting) => {
  const triggers = new Map<string, TurnTrigger>()
  const batches = new Map<string, ParentBatch>()
  const flushing = new Set<string>()

  const stoppedWork = (id: string) => {
    const agent = ctx.get(agents)?.get(id)
    return Boolean(agent && (agent.paused || stopsWork(agent)))
  }

  const busy = (session: Session) => (!stoppedWork(session.id) && ctx.turns.pending(session).some(item => !item.held)) || runningSubagents(ctx, session)

  const childActive = (thread: string) => {
    const session = ctx.sessions.open(thread)
    if (!session || stoppedWork(thread)) return false
    if (ctx.turns.current?.(session)) return true
    const latest = ctx.turns.list?.(session, undefined, 1)?.[0]
    if (latest && latest.ended === undefined) return true
    return busy(session)
  }

  const archived = ({ id }: ConversationRef) => Boolean(ctx.sessions.open(id)?.archived)

  const carriedOn = (result: TurnResult, info: TurnInfo) => !!ctx.get(carrying)?.continues(result, info.selection)

  const parentRunning = (parent: ConversationRef) => {
    const session = ctx.sessions.open(parent.id)
    const current = session && ctx.turns.current?.(session)
    return current?.status === 'running'
  }

  const starterOf = (session: Session): Starter | undefined => {
    const recorded = starters.of(session)
    if (recorded) return recorded
    if (session.kind !== 'agent' || !session.parent) return undefined
    const parent = ctx.sessions.open(session.parent)
    return parent ? { owner: parent.owner, id: parent.id } : undefined
  }

  const batchFor = (parent: ConversationRef): ParentBatch => {
    const existing = batches.get(parent.id)
    if (existing) return existing
    const created: ParentBatch = { parent, members: new Set(), active: new Set(), results: new Map() }
    batches.set(parent.id, created)
    return created
  }

  for (const row of assignments.listBatches()) {
    const batch = batchFor(row.parent)
    batch.members.add(row.thread)
    if (row.active) batch.active.add(row.thread)
    if (row.result) batch.results.set(row.thread, row.result)
  }

  const activateBatchMember = (parent: ConversationRef, thread: string) => {
    const batch = batchFor(parent)
    batch.members.add(thread)
    batch.active.add(thread)
    assignments.upsertBatchMember(parent, thread, true)
  }

  const activateExistingBatchMember = (parent: ConversationRef, thread: string) => {
    const batch = batches.get(parent.id)
    if (!batch) return
    batch.members.add(thread)
    batch.active.add(thread)
    assignments.upsertBatchMember(parent, thread, true)
  }

  const triggerFromAssignment = (saved: Assignment, sessionId: string): TurnTrigger => {
    if (saved.kind === 'parent') {
      if (!saved.reply.pc && batches.get(saved.reply.id)?.members.has(sessionId)) {
        return { kind: 'batch-followup', parent: { owner: saved.reply.owner, id: saved.reply.id } }
      }
      return { kind: 'parent', parent: saved.reply }
    }
    const batchParent = saved.parent && batches.has(saved.parent.id) ? saved.parent : undefined
    return { kind: 'peer', peer: { owner: saved.reply.owner, id: saved.reply.id }, ...(batchParent && { batchParent }) }
  }

  const classify = (session: Session, senderId: string | undefined, origin: TurnInfo['origin']): TurnTrigger => {
    if (session.kind !== 'agent' || origin === 'user') return { kind: 'user' }
    const parentStarter = starterOf(session)
    if (senderId) {
      if (parentStarter && senderId === parentStarter.id) return { kind: 'parent', parent: parentStarter }
      const peerSession = ctx.sessions.open(senderId)
      if (!peerSession) return { kind: 'user' }
      const peer: ConversationRef = { owner: peerSession.owner, id: peerSession.id }
      const batchParent = parentStarter && !parentStarter.pc && batches.has(parentStarter.id) ? { owner: parentStarter.owner, id: parentStarter.id } : undefined
      return { kind: 'peer', peer, ...(batchParent && { batchParent }) }
    }
    const saved = assignments.get(session.id)
    if (saved) return triggerFromAssignment(saved, session.id)
    if (origin === 'job') return { kind: 'user' }
    const recorded = starters.of(session)
    if (recorded) return { kind: 'parent', parent: recorded }
    return { kind: 'user' }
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

  const maybeFlush = async (parentId: string) => {
    if (flushing.has(parentId)) return
    const batch = batches.get(parentId)
    if (!batch || batch.active.size > 0 || parentRunning(batch.parent)) return
    const snapshot = [...batch.results.entries()]
    if (!snapshot.length || archived(batch.parent)) {
      batches.delete(parentId)
      assignments.deleteBatch(parentId)
      return
    }
    const entries = snapshot.map(([, result]) => result)
    const reports = entries.map(entry => entry.report)
    const text = batchNotice(reports)
    const allQuiet = entries.every(entry => entry.quiet)
    const clientRequestId =
      entries.length === 1
        ? `${entries[0]!.report.thread}@${entries[0]!.turnId}`
        : `batch:${entries.map(entry => `${entry.report.thread}@${entry.turnId}`).join(',')}`

    flushing.add(parentId)
    let delivered = false
    try {
      await (allQuiet ? owners.record(batch.parent, text) : owners.deliver(batch.parent, { text, clientRequestId }))
      delivered = true
      for (const [thread, result] of snapshot) {
        if (batch.results.get(thread) === result) batch.results.delete(thread)
      }
      if (batch.active.size === 0 && batch.results.size === 0) {
        batches.delete(parentId)
        assignments.deleteBatch(parentId)
      } else {
        assignments.deleteDeliveredResults(
          parentId,
          snapshot.map(([thread, result]) => ({ thread, turnId: result.turnId })),
        )
      }
    } finally {
      flushing.delete(parentId)
    }
    if (delivered && batches.has(parentId)) {
      await maybeFlush(parentId)
    }
  }

  const clearActiveChild = (thread: string) => {
    for (const [parentId, batch] of [...batches]) {
      if (!batch.active.delete(thread)) continue
      assignments.upsertBatchMember(batch.parent, thread, false)
      maybeFlush(parentId).catch(error => ctx.report(error))
    }
  }

  const removeThread = (removed: string) => {
    batches.delete(removed)
    const affectedParents = assignments.removeThread(removed)
    for (const parentId of affectedParents) {
      const batch = batches.get(parentId)
      if (!batch) continue
      batch.members.delete(removed)
      batch.active.delete(removed)
      maybeFlush(parentId).catch(error => ctx.report(error))
    }
  }

  const reconcileBatches = () => {
    for (const [parentId, batch] of [...batches]) {
      let changed = false
      for (const thread of [...batch.active]) {
        if (childActive(thread)) continue
        batch.active.delete(thread)
        if (!ctx.sessions.open(thread)) {
          batch.members.delete(thread)
          assignments.removeBatchMember(parentId, thread)
        } else {
          assignments.upsertBatchMember(batch.parent, thread, false)
        }
        changed = true
      }
      if (changed || (batch.active.size === 0 && batch.results.size > 0)) {
        maybeFlush(parentId).catch(error => ctx.report(error))
      }
    }
  }

  if (batches.size > 0) {
    if (typeof ctx.settled === 'function') void ctx.settled().then(reconcileBatches)
    else reconcileBatches()
  }

  const recordBatchResult = (parent: ConversationRef, session: Session, report: Report, turnId: string) => {
    const batch = batchFor(parent)
    const clientRequestId = `${session.id}@${turnId}`
    const quiet = stopped.delete(session.id)
    if (!answered.delete(clientRequestId) && !waits.has(parent, session.id)) {
      const result: BatchResult = { report, quiet, turnId }
      batch.results.set(session.id, result)
      assignments.saveBatchResult(parent, session.id, result)
    } else {
      assignments.upsertBatchMember(parent, session.id, false)
    }
    batch.active.delete(session.id)
    maybeFlush(parent.id).catch(error => ctx.report(error))
  }

  const finishPeerTurn = async (peer: ConversationRef, batchParent: ConversationRef | undefined, session: Session, report: Report, turnId: string) => {
    const finish: Finish = { to: peer, thread: session.id, text: reportOf(report), clientRequestId: `${session.id}@${turnId}` }
    const batch = batchParent ? batches.get(batchParent.id) : undefined
    if (batch && !waits.has(batchParent!, session.id)) {
      const result: BatchResult = { report, quiet: false, turnId }
      batch.results.set(session.id, result)
      assignments.saveBatchResult(batchParent!, session.id, result)
    } else if (batch) {
      assignments.upsertBatchMember(batchParent!, session.id, false)
    }
    try {
      await tell(finish)
    } finally {
      if (batch) {
        batch.active.delete(session.id)
        await maybeFlush(batchParent!.id)
      }
    }
  }

  ctx.on(turnStart, (session, prompt, info) => {
    if (info.origin === 'user') assignments.clear(session.id)
    const trigger = classify(session, senderOf(prompt), info.origin)
    triggers.set(info.id, trigger)
    if (trigger.kind === 'parent') {
      assignments.set(session.id, { kind: 'parent', reply: trigger.parent })
      if (!trigger.parent.pc) activateBatchMember({ owner: trigger.parent.owner, id: trigger.parent.id }, session.id)
    } else if (trigger.kind === 'peer') {
      assignments.set(session.id, { kind: 'peer', reply: trigger.peer, ...(trigger.batchParent && { parent: trigger.batchParent }) })
      if (trigger.batchParent) activateExistingBatchMember(trigger.batchParent, session.id)
    } else if (trigger.kind === 'batch-followup') {
      activateExistingBatchMember(trigger.parent, session.id)
    }
  })

  ctx.on(sessionRemove, removeThread)
  ctx.on(agentRemove, removeThread)
  ctx.on(agentChange, agent => {
    if (agent.paused || stopsWork(agent)) clearActiveChild(agent.id)
  })
  ctx.on(turnLost, (session, info) => {
    triggers.delete(info.id)
    stopped.delete(session.id)
    if (batches.has(session.id)) maybeFlush(session.id).catch(error => ctx.report(error))
    clearActiveChild(session.id)
  })

  ctx.on(turnEnd, (session, result, info) => {
    const trigger = triggers.get(info.id) ?? classify(session, lastSenderOf(session), info.origin)
    triggers.delete(info.id)

    if (batches.has(session.id)) maybeFlush(session.id).catch(error => ctx.report(error))

    if (trigger.kind === 'user') return void stopped.delete(session.id)
    if (carriedOn(result, info) || busy(session)) return void stopped.delete(session.id)

    const report = reportFor(session, result, info)
    if (trigger.kind === 'parent') {
      if (trigger.parent.pc) {
        const finish: Finish = { to: { owner: trigger.parent.owner, id: trigger.parent.id }, thread: session.id, text: reportOf(report), clientRequestId: `${session.id}@${info.id}` }
        return tellAway(trigger.parent.pc, finish)
      }
      recordBatchResult({ owner: trigger.parent.owner, id: trigger.parent.id }, session, report, info.id)
      return
    }
    if (trigger.kind === 'batch-followup') {
      recordBatchResult(trigger.parent, session, report, info.id)
      return
    }
    finishPeerTurn(trigger.peer, trigger.batchParent, session, report, info.id).catch(error => ctx.report(error))
  })

  return tell
}
