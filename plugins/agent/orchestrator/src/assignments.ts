import type { ConversationRef, Owner } from '@sand/engine/contract'
import type { Ledger } from '@sand/ledger/contract'
import type { Report, Starter } from './contract'

type AssignmentKind = 'parent' | 'peer'

interface Assignment {
  kind: AssignmentKind
  reply: Starter
  parent?: ConversationRef
}

interface BatchResult {
  report: Report
  quiet: boolean
  turnId: string
}

interface BatchRow {
  parent: ConversationRef
  thread: string
  active: boolean
  result?: BatchResult
}

interface AssignmentRecord {
  kind: AssignmentKind
  reply_owner: Owner
  reply_id: string
  reply_pc: string | null
  parent_owner: Owner | null
  parent_id: string | null
}

interface BatchRecord {
  parent_id: string
  parent_owner: Owner
  thread: string
  active: number
  report: string | null
  quiet: number
  turn_id: string | null
}

function assignmentOf(row: AssignmentRecord): Assignment {
  const reply: Starter = { owner: row.reply_owner, id: row.reply_id, ...(row.reply_pc && { pc: row.reply_pc }) }
  const parent: ConversationRef | undefined = row.parent_owner && row.parent_id ? { owner: row.parent_owner, id: row.parent_id } : undefined
  return { kind: row.kind, reply, ...(parent && { parent }) }
}

function batchRowOf(row: BatchRecord): BatchRow {
  const result = row.report && row.turn_id ? { report: JSON.parse(row.report) as Report, quiet: row.quiet === 1, turnId: row.turn_id } : undefined
  return {
    parent: { owner: row.parent_owner, id: row.parent_id },
    thread: row.thread,
    active: row.active === 1,
    ...(result && { result }),
  }
}

function openAssignments(ledger: Ledger) {
  const one = ledger.db.query<AssignmentRecord, { thread: string }>(
    'select kind, reply_owner, reply_id, reply_pc, parent_owner, parent_id from agent_assignments where thread = $thread',
  )
  const upsert = ledger.db.query(
    `insert into agent_assignments (thread, kind, reply_owner, reply_id, reply_pc, parent_owner, parent_id, updated_at)
     values ($thread, $kind, $replyOwner, $replyId, $replyPc, $parentOwner, $parentId, $updatedAt)
     on conflict(thread) do update set
       kind = excluded.kind,
       reply_owner = excluded.reply_owner,
       reply_id = excluded.reply_id,
       reply_pc = excluded.reply_pc,
       parent_owner = excluded.parent_owner,
       parent_id = excluded.parent_id,
       updated_at = excluded.updated_at`,
  )
  const remove = ledger.db.query('delete from agent_assignments where thread = $thread')
  const allBatches = ledger.db.query<BatchRecord, []>(
    'select parent_id, parent_owner, thread, active, report, quiet, turn_id from agent_batches',
  )
  const upsertMember = ledger.db.query(
    `insert into agent_batches (parent_id, parent_owner, thread, active)
     values ($parentId, $parentOwner, $thread, $active)
     on conflict(parent_id, thread) do update set active = excluded.active`,
  )
  const saveResult = ledger.db.query(
    `insert into agent_batches (parent_id, parent_owner, thread, active, report, quiet, turn_id)
     values ($parentId, $parentOwner, $thread, 0, $report, $quiet, $turnId)
     on conflict(parent_id, thread) do update set
       active = 0,
       report = excluded.report,
       quiet = excluded.quiet,
       turn_id = excluded.turn_id`,
  )
  const clearBatch = ledger.db.query('delete from agent_batches where parent_id = $parentId')
  const parentsOfThread = ledger.db.query<{ parent_id: string }, { thread: string }>('select parent_id from agent_batches where thread = $thread')
  const removeBatchMember = ledger.db.query('delete from agent_batches where thread = $thread')
  const removeParentBatchMember = ledger.db.query('delete from agent_batches where parent_id = $parentId and thread = $thread')
  const removeDeliveredResult = ledger.db.query(
    'delete from agent_batches where parent_id = $parentId and thread = $thread and active = 0 and turn_id = $turnId',
  )

  return {
    get(thread: string): Assignment | undefined {
      const row = one.get({ thread })
      return row ? assignmentOf(row) : undefined
    },
    set(thread: string, { kind, reply, parent }: Assignment) {
      upsert.run({
        thread,
        kind,
        replyOwner: reply.owner,
        replyId: reply.id,
        replyPc: reply.pc ?? null,
        parentOwner: parent?.owner ?? null,
        parentId: parent?.id ?? null,
        updatedAt: Date.now(),
      })
    },
    clear(thread: string) {
      remove.run({ thread })
    },
    listBatches(): BatchRow[] {
      return allBatches.all().map(batchRowOf)
    },
    upsertBatchMember(parent: ConversationRef, thread: string, active: boolean) {
      upsertMember.run({ parentId: parent.id, parentOwner: parent.owner, thread, active: active ? 1 : 0 })
    },
    saveBatchResult(parent: ConversationRef, thread: string, result: BatchResult) {
      saveResult.run({
        parentId: parent.id,
        parentOwner: parent.owner,
        thread,
        report: JSON.stringify(result.report),
        quiet: result.quiet ? 1 : 0,
        turnId: result.turnId,
      })
    },
    deleteBatch(parentId: string) {
      clearBatch.run({ parentId })
    },
    removeBatchMember(parentId: string, thread: string) {
      removeParentBatchMember.run({ parentId, thread })
    },
    deleteDeliveredResults(parentId: string, delivered: Array<{ thread: string; turnId: string }>) {
      ledger.tx(() => {
        for (const { thread, turnId } of delivered) removeDeliveredResult.run({ parentId, thread, turnId })
      })
    },
    removeThread(thread: string): string[] {
      return ledger.tx(() => {
        remove.run({ thread })
        clearBatch.run({ parentId: thread })
        const affected = parentsOfThread.all({ thread }).map(row => row.parent_id)
        removeBatchMember.run({ thread })
        return affected
      })
    },
  }
}

type Assignments = ReturnType<typeof openAssignments>

export { openAssignments }
export type { Assignment, Assignments, BatchResult, BatchRow }
