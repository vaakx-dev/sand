import type { Owner } from '@sand/engine/contract'
import type { Ledger } from '@sand/ledger/contract'
import type { Starter } from './contract'

interface TurnCallback {
  requestId: string
  thread: string
  turnId: string | null
  target: Starter
  createdAt: number
}

interface CallbackRecord {
  request_id: string
  thread: string
  turn_id: string | null
  target_owner: Owner
  target_id: string
  target_pc: string | null
  created_at: number
}

function callbackOf(row: CallbackRecord): TurnCallback {
  const target: Starter = { owner: row.target_owner, id: row.target_id, ...(row.target_pc && { pc: row.target_pc }) }
  return {
    requestId: row.request_id,
    thread: row.thread,
    turnId: row.turn_id,
    target,
    createdAt: row.created_at,
  }
}

function openCallbacks(ledger: Ledger) {
  const insert = ledger.db.query(
    `insert or ignore into turn_callbacks (request_id, thread, turn_id, target_owner, target_id, target_pc, created_at)
     values ($requestId, $thread, $turnId, $targetOwner, $targetId, $targetPc, $createdAt)`,
  )
  const bind = ledger.db.query(
    'update turn_callbacks set turn_id = $turnId where thread = $thread and request_id = $requestId and turn_id is null',
  )
  const byTurn = ledger.db.query<CallbackRecord, { thread: string; turnId: string }>(
    `select request_id, thread, turn_id, target_owner, target_id, target_pc, created_at
     from turn_callbacks
     where thread = $thread and turn_id = $turnId
     order by created_at, target_id`,
  )
  const all = ledger.db.query<CallbackRecord, []>(
    `select request_id, thread, turn_id, target_owner, target_id, target_pc, created_at
     from turn_callbacks
     order by created_at, request_id, target_id`,
  )
  const removeOne = ledger.db.query('delete from turn_callbacks where request_id = $requestId and target_id = $targetId')
  const removeByTurn = ledger.db.query('delete from turn_callbacks where thread = $thread and turn_id = $turnId')
  const removeByThread = ledger.db.query('delete from turn_callbacks where thread = $thread or target_id = $thread')

  return {
    register(requestId: string, thread: string, targets: Starter[], turnId?: string) {
      if (!targets.length) return
      ledger.tx(() => {
        const createdAt = Date.now()
        for (const target of targets) {
          insert.run({
            requestId,
            thread,
            turnId: turnId ?? null,
            targetOwner: target.owner,
            targetId: target.id,
            targetPc: target.pc ?? null,
            createdAt,
          })
        }
      })
    },
    bindTurn(thread: string, requestId: string, turnId: string) {
      bind.run({ thread, requestId, turnId })
    },
    forTurn(thread: string, turnId: string): TurnCallback[] {
      return byTurn.all({ thread, turnId }).map(callbackOf)
    },
    list(): TurnCallback[] {
      return all.all().map(callbackOf)
    },
    remove(requestId: string, targetId: string) {
      removeOne.run({ requestId, targetId })
    },
    removeTurn(thread: string, turnId: string) {
      removeByTurn.run({ thread, turnId })
    },
    removeThread(thread: string) {
      removeByThread.run({ thread })
    },
  }
}

type Callbacks = ReturnType<typeof openCallbacks>

export { openCallbacks }
export type { Callbacks, TurnCallback }
