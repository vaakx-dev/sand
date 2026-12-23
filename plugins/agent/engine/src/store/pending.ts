import type { Prompt } from '@sand/chats/contract'
import type { Database } from 'bun:sqlite'
import { type PendingItem, type PendingKind, type Priority, priorities, type TurnOrigin } from '../contract'

interface Row {
  client_request_id: string | null
  id: string
  kind: PendingKind
  prompt: string
  label: string
  origin: TurnOrigin
  rank: number
  fresh: number
  held: number
  at: number
}

export type NewPending = Pick<PendingItem, 'clientRequestId' | 'kind' | 'prompt' | 'label' | 'origin' | 'priority' | 'fresh'>

type Revision = Pick<PendingItem, 'prompt' | 'label'>

export type Holding = 'user' | 'none'

const AGING_MS = 10 * 60_000

const rankOf = (priority: Priority) => priorities.indexOf(priority)

function parsePrompt(raw: string, fallback: string): Prompt {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed === 'string' || Array.isArray(parsed)) return parsed
  } catch {}
  return fallback
}

const itemOf = (row: Row): PendingItem => ({
  id: row.id,
  ...(row.client_request_id && { clientRequestId: row.client_request_id }),
  kind: row.kind,
  label: row.label,
  prompt: parsePrompt(row.prompt, row.label),
  origin: row.origin,
  priority: priorities[row.rank] ?? 'user',
  fresh: row.fresh === 1,
  held: row.held === 1,
  at: row.at,
})

const settleSql = `update pending set kind = 'queue',
  held = $holding = 'user' and origin = 'user'
  where conversation = $conversation and kind = 'steer'`

const scoped = 'conversation = $conversation'

const waitingSql = `kind = 'queue' and held = 0`

function batchable(item: PendingItem) {
  return item.origin === 'job' && !item.fresh && (typeof item.prompt === 'string' || item.prompt.every(block => block.type === 'text'))
}

export const createPendingStore = (db: Database) => {
  const inserted = db.query<Row, Record<string, string | number | null>>(
    `insert into pending (id, owner, conversation, kind, prompt, label, origin, rank, fresh, at, client_request_id)
      values ($id, 'thread', $conversation, $kind, $prompt, $label, $origin, $rank, $fresh, $at, $clientRequestId) returning *`,
  )
  const listed = db.query<Row, { conversation: string }>(`select * from pending where ${scoped} order by at, id`)
  const steers = db.query<Row, { conversation: string }>(`select * from pending where ${scoped} and kind = 'steer' order by at, id`)
  const ordered = db.query<Row, { conversation: string; now: number; agingMs: number }>(
    `select * from pending where ${scoped} and kind = 'queue' order by rank - ($now - at) / $agingMs, at, id`,
  )
  const alike = db.query<Row, Record<string, string | number>>(
    `select * from pending where ${scoped} and ${waitingSql} and origin = $origin and rank = $rank and fresh = $fresh order by at, id limit 1`,
  )
  const revised = db.query(`update pending set prompt = $prompt, label = $label where ${scoped} and id = $id`)
  const found = db.query(`select 1 from pending where ${scoped} and id = $id`)
  const heldNow = db.query(`select 1 from pending where ${scoped} and id = $id and held = 1`)
  const removed = db.query(`delete from pending where ${scoped} and id = $id`)
  const held = db.query(`update pending set held = $held where ${scoped} and id = $id and kind = 'queue'`)
  const settled = db.query(settleSql)
  const waiting = db.query<{ conversation: string }, []>(`select distinct conversation from pending where ${waitingSql}`)
  const cleared = db.query(`delete from pending where ${scoped}`)

  function next(conversation: string) {
    const batch: PendingItem[] = []
    for (const row of ordered.iterate({ conversation, now: Date.now(), agingMs: AGING_MS })) {
      if (row.held && !batch.length) continue
      if (row.held) break
      const item = itemOf(row)
      const first = batch[0]
      const join = batchable(item)
      if (first && (!join || first.priority !== item.priority)) break
      batch.push(item)
      if (!join) break
    }
    return batch
  }

  return {
    add: (conversation: string, { prompt, priority, fresh, ...item }: NewPending) =>
      itemOf(
        inserted.get({
          ...item,
          clientRequestId: item.clientRequestId ?? null,
          conversation,
          id: Bun.randomUUIDv7(),
          prompt: JSON.stringify(prompt),
          rank: rankOf(priority),
          fresh: Number(fresh),
          at: Date.now(),
        })!,
      ),
    list: (conversation: string) => listed.all({ conversation }).map(itemOf),
    steers: (conversation: string) => steers.all({ conversation }).map(itemOf),
    next,
    alike(conversation: string, { origin, priority, fresh }: Pick<PendingItem, 'origin' | 'priority' | 'fresh'>) {
      const row = alike.get({ conversation, origin, rank: rankOf(priority), fresh: Number(fresh) })
      return row ? itemOf(row) : undefined
    },
    revise: (conversation: string, id: string, { prompt, label }: Revision) =>
      void revised.run({ conversation, id, prompt: JSON.stringify(prompt), label }),
    has: (conversation: string, id: string) => found.get({ conversation, id }) !== null,
    held: (conversation: string, id: string) => heldNow.get({ conversation, id }) !== null,
    remove: (conversation: string, id: string) => removed.run({ conversation, id }).changes > 0,
    take(conversation: string, batch: PendingItem[]) {
      if (!Bun.deepEquals(batch, next(conversation))) return false
      for (const { id } of batch) removed.run({ conversation, id })
      return true
    },
    hold: (conversation: string, id: string, hold: boolean) => held.run({ conversation, id, held: Number(hold) }).changes > 0,
    settle: (conversation: string, holding: Holding) => settled.run({ conversation, holding }).changes > 0,
    waiting: () => waiting.all().map(row => row.conversation),
    clear: (conversation: string) => void cleared.run({ conversation }),
  }
}
