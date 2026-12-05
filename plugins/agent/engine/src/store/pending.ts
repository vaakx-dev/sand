import type { Database } from 'bun:sqlite'
import { type ConversationRef, type Owner, type PendingItem, type PendingKind, type Priority, priorities, type TurnOrigin } from '../contract'
import { keyOf } from './key'

interface Row {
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

export type NewPending = Pick<PendingItem, 'kind' | 'prompt' | 'label' | 'origin' | 'priority' | 'fresh'>

type Revision = Pick<PendingItem, 'prompt' | 'label'>

export type Holding = 'user' | 'none'

type Key = ReturnType<typeof keyOf>

const AGING_MS = 10 * 60_000

const rankOf = (priority: Priority) => priorities.indexOf(priority)

const itemOf = (row: Row): PendingItem => ({
  id: row.id,
  kind: row.kind,
  label: row.label,
  prompt: JSON.parse(row.prompt),
  origin: row.origin,
  priority: priorities[row.rank] ?? 'user',
  fresh: row.fresh === 1,
  held: row.held === 1,
  at: row.at,
})

const settleSql = `update pending set kind = 'queue',
  held = $holding = 'user' and origin = 'user'
  where owner = $owner and conversation = $conversation and kind = 'steer'`

const scoped = 'owner = $owner and conversation = $conversation'

const waitingSql = `kind = 'queue' and held = 0`

export const createPendingStore = (db: Database) => {
  const inserted = db.query<Row, Record<string, string | number>>(
    `insert into pending (id, owner, conversation, kind, prompt, label, origin, rank, fresh, at)
      values ($id, $owner, $conversation, $kind, $prompt, $label, $origin, $rank, $fresh, $at) returning *`,
  )
  const listed = db.query<Row, Key>(`select * from pending where ${scoped} order by at, id`)
  const steers = db.query<Row, Key>(`select * from pending where ${scoped} and kind = 'steer' order by at, id`)
  const next = db.query<Row, Key & { now: number; agingMs: number }>(
    `select * from pending where ${scoped} and ${waitingSql} order by rank - ($now - at) / $agingMs, at, id limit 1`,
  )
  const alike = db.query<Row, Record<string, string | number>>(
    `select * from pending where ${scoped} and ${waitingSql} and rank = $rank and fresh = $fresh order by at, id limit 1`,
  )
  const revised = db.query(`update pending set prompt = $prompt, label = $label where ${scoped} and id = $id`)
  const found = db.query(`select 1 from pending where ${scoped} and id = $id`)
  const heldNow = db.query(`select 1 from pending where ${scoped} and id = $id and held = 1`)
  const removed = db.query(`delete from pending where ${scoped} and id = $id`)
  const taken = db.query(`delete from pending where ${scoped} and id = $id and prompt = $prompt`)
  const held = db.query(`update pending set held = $held where ${scoped} and id = $id and kind = 'queue'`)
  const settled = db.query(settleSql)
  const waiting = db.query<{ conversation: string }, { owner: Owner }>(`select distinct conversation from pending where owner = $owner and ${waitingSql}`)
  const cleared = db.query(`delete from pending where ${scoped}`)

  return {
    add: (conversation: ConversationRef, { prompt, priority, fresh, ...item }: NewPending) =>
      itemOf(
        inserted.get({
          ...item,
          ...keyOf(conversation),
          id: Bun.randomUUIDv7(),
          prompt: JSON.stringify(prompt),
          rank: rankOf(priority),
          fresh: Number(fresh),
          at: Date.now(),
        })!,
      ),
    list: (conversation: ConversationRef) => listed.all(keyOf(conversation)).map(itemOf),
    steers: (conversation: ConversationRef) => steers.all(keyOf(conversation)).map(itemOf),
    next(conversation: ConversationRef) {
      const row = next.get({ ...keyOf(conversation), now: Date.now(), agingMs: AGING_MS })
      return row ? itemOf(row) : undefined
    },
    alike(conversation: ConversationRef, { priority, fresh }: Pick<PendingItem, 'priority' | 'fresh'>) {
      const row = alike.get({ ...keyOf(conversation), rank: rankOf(priority), fresh: Number(fresh) })
      return row ? itemOf(row) : undefined
    },
    revise: (conversation: ConversationRef, id: string, { prompt, label }: Revision) =>
      void revised.run({ ...keyOf(conversation), id, prompt: JSON.stringify(prompt), label }),
    has: (conversation: ConversationRef, id: string) => found.get({ ...keyOf(conversation), id }) !== null,
    held: (conversation: ConversationRef, id: string) => heldNow.get({ ...keyOf(conversation), id }) !== null,
    remove: (conversation: ConversationRef, id: string) => removed.run({ ...keyOf(conversation), id }).changes > 0,
    take: (conversation: ConversationRef, { id, prompt }: Pick<PendingItem, 'id' | 'prompt'>) =>
      taken.run({ ...keyOf(conversation), id, prompt: JSON.stringify(prompt) }).changes > 0,
    hold: (conversation: ConversationRef, id: string, hold: boolean) => held.run({ ...keyOf(conversation), id, held: Number(hold) }).changes > 0,
    settle: (conversation: ConversationRef, holding: Holding) => settled.run({ ...keyOf(conversation), holding }).changes > 0,
    waiting: (owner: Owner) => waiting.all({ owner }).map(row => row.conversation),
    clear: (conversation: ConversationRef) => void cleared.run(keyOf(conversation)),
  }
}

export type PendingStore = ReturnType<typeof createPendingStore>
