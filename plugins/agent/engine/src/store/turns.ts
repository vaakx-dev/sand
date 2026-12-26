import type { Effort, Selection, Speed, Usage } from '@sand/accounts/contract'
import type { Message } from '@sand/chats/contract'
import { emptyUsage } from '@sand/usage/contract'
import { databaseBusy } from '@sand/util'
import type { Database } from 'bun:sqlite'
import type { TurnEnding, TurnInfo, TurnOrigin, TurnStatus, WaitReason } from '../contract'

interface Row {
  id: string
  conversation: string
  ordinal: number
  status: TurnStatus
  origin: TurnOrigin
  source: string
  model: string
  effort: Effort | null
  speed: Speed
  provider_thread: string | null
  prompt: string
  step: number
  usage: string
  partial: string | null
  outputs: string | null
  recoveries: number
  handed: number
  lease: number
  waiting: string | null
  stop_reason: TurnEnding['stopReason'] | null
  error: string | null
  detail: string | null
  started: number
  ended: number | null
  pending: string | null
}

interface NewTurn {
  id: string
  session: string
  origin: TurnOrigin
  selection: Selection
  prompt: string
  holder: string
  lease: number
  started: number
  pending?: string[]
}

interface Ending {
  status: TurnStatus
  stopReason: TurnEnding['stopReason']
  error?: string
  detail?: string
}

interface Stale {
  id: string
  session: string
  prompt: string
  thread?: string
  partial?: Message
  outputs: Record<string, string>
  recoveries: number
  handed?: { at: number }
}

type ForeignTurn = Pick<Row, 'id' | 'conversation' | 'status' | 'waiting'>

type StaleRow = Pick<Row, 'id' | 'conversation' | 'prompt' | 'provider_thread' | 'partial' | 'outputs' | 'recoveries' | 'handed' | 'lease'>

const waitsOf = (waiting: string | null): WaitReason[] => (waiting ? JSON.parse(waiting) : [])

const infoOf = (row: Row): TurnInfo => {
  const waiting = row.status === 'waiting' ? waitsOf(row.waiting).at(-1) : undefined
  return {
    id: row.id,
    session: row.conversation,
    ordinal: row.ordinal,
    status: row.status,
    origin: row.origin,
    selection: { source: row.source, model: row.model, ...(row.effort && { effort: row.effort }), speed: row.speed },
    ...(row.provider_thread && { providerThread: row.provider_thread }),
    prompt: row.prompt,
    step: row.step,
    usage: JSON.parse(row.usage),
    ...(waiting && { waiting }),
    ...(row.stop_reason && { stopReason: row.stop_reason }),
    ...(row.error && { error: row.error }),
    ...(row.detail && { detail: row.detail }),
    started: row.started,
    ...(row.ended !== null && { ended: row.ended }),
    ...(row.pending && { pending: row.pending }),
  }
}

const staleOf = (row: StaleRow): Stale => ({
  id: row.id,
  session: row.conversation,
  prompt: row.prompt,
  ...(row.provider_thread && { thread: row.provider_thread }),
  ...(row.partial && { partial: JSON.parse(row.partial) }),
  outputs: row.outputs ? JSON.parse(row.outputs) : {},
  recoveries: row.recoveries,
  ...(row.handed && { handed: { at: row.lease } }),
})

const insertSql = `insert into turns (id, owner, conversation, ordinal, status, origin, source, model, effort, speed, prompt, holder, lease, usage, started, pending, additional_pending)
  values ($id, 'thread', $conversation, (select coalesce(max(ordinal), 0) + 1 from turns where conversation = $conversation), 'running',
    $origin, $source, $model, $effort, $speed, $prompt, $holder, $lease, $usage, $started, $pending, $additionalPending)
  returning *`

const finishSql = `update turns set status = $status, stop_reason = $stopReason, error = $error, detail = $detail, ended = $ended, waiting = null, partial = null, outputs = null
  where id = $id and holder = $holder and ended is null`

const unlessBusy = <T>(write: () => T) => {
  try {
    return write()
  } catch (error) {
    if (databaseBusy(error)) return undefined
    throw error
  }
}

function createTurnStore(db: Database) {
  db.run('create index if not exists turns_history on turns (conversation, ordinal desc)')
  db.run('create index if not exists turns_active on turns (conversation, ordinal desc) where ended is null')
  const insert = db.query<Row, Record<string, string | number | null>>(insertSql)
  const byId = db.query<Row, { id: string }>('select * from turns where id = $id')
  const open = db.query<Row, { conversation: string; now: number }>(
    'select * from turns where conversation = $conversation and ended is null and lease > $now order by ordinal desc limit 1',
  )
  const live = db.query<Row, { now: number }>('select * from turns where ended is null and lease > $now')
  const foreign = db.query<ForeignTurn, { holder: string }>(
    'select id, conversation, status, waiting from turns where ended is null and holder != $holder',
  )
  const opened = db.query<{ id: string }, { conversation: string; pending: string }>(
    `select id from turns where conversation = $conversation and
      (pending = $pending or (additional_pending is not null and $pending in (select value from json_each(additional_pending))))`,
  )
  const listed = db.query<Row, { conversation: string; before: number; limit: number }>(
    'select * from turns where conversation = $conversation and ordinal < $before order by ordinal desc limit $limit',
  )
  const owns = db.query<{ id: string }, { id: string; holder: string }>('select id from turns where id = $id and holder = $holder and ended is null')
  const waited = db.query('update turns set status = $status, waiting = $waiting where id = $id and holder = $holder and ended is null')
  const stepped = db.query('update turns set step = step + 1 where id = $id and holder = $holder and ended is null')
  const threaded = db.query('update turns set provider_thread = $thread where id = $id and holder = $holder and ended is null')
  const used = db.query('update turns set usage = $usage, partial = null, recoveries = 0 where id = $id')
  const written = db.query('update turns set partial = $partial where id = $id and holder = $holder and ended is null')
  const outputted = db.query('update turns set outputs = $outputs where id = $id and holder = $holder and ended is null')
  const finished = db.query(finishSql)
  const renewed = db.query<{ id: string; cancel: number }, { holder: string; lease: number }>(
    'update turns set lease = $lease where holder = $holder and ended is null and handed = 0 returning id, cancel',
  )
  const cancelled = db.query('update turns set cancel = 1 where id = $id and ended is null')
  const expired = db.query<Pick<StaleRow, 'id' | 'conversation' | 'handed' | 'lease'>, { holder: string; now: number }>(
    'select id, conversation, handed, lease from turns where ended is null and lease <= $now and holder != $holder',
  )
  const stale = db.query<StaleRow, { id: string; holder: string; now: number }>(
    'select id, conversation, prompt, provider_thread, partial, outputs, recoveries, handed, lease from turns where id = $id and ended is null and lease <= $now and holder != $holder',
  )
  const handedOver = db.query('update turns set handed = 1, lease = $now where id = $id and holder = $holder and ended is null and cancel = 0')
  const adopted = db.query<Row, { id: string; holder: string; lease: number; now: number }>(
    `update turns set holder = $holder, lease = $lease, status = 'running', waiting = null, recoveries = recoveries + 1 - handed, handed = 0
      where id = $id and ended is null and lease <= $now and cancel = 0
        and not exists (select 1 from turns later where later.conversation = turns.conversation and later.ordinal > turns.ordinal)
      returning *`,
  )
  const removed = db.query('delete from turns where conversation = $conversation')
  const lost = db.query(
    "update turns set status = 'lost', stop_reason = 'lost', ended = $now, waiting = null, partial = null, outputs = null where id = $id and ended is null and lease <= $now",
  )

  return {
    open({ selection, session, pending, ...turn }: NewTurn) {
      const row = insert.get({
        ...turn,
        pending: pending?.[0] ?? null,
        additionalPending: pending && pending.length > 1 ? JSON.stringify(pending.slice(1)) : null,
        conversation: session,
        source: selection.source,
        model: selection.model,
        effort: selection.effort ?? null,
        speed: selection.speed,
        usage: JSON.stringify(emptyUsage()),
      })
      return infoOf(row!)
    },
    assertOwner(id: string, holder: string) {
      if (!owns.get({ id, holder })) throw new Error('Turn ownership changed')
    },
    current(session: string, includeExpired = false) {
      const row = open.get({ conversation: session, now: includeExpired ? -1 : Date.now() })
      return row ? infoOf(row) : undefined
    },
    get(id: string) {
      const row = byId.get({ id })
      return row ? infoOf(row) : undefined
    },
    from: (session: string, pending: string) => opened.get({ conversation: session, pending })?.id,
    live: () => live.all({ now: Date.now() }).map(infoOf),
    list: (session: string, before = Number.MAX_SAFE_INTEGER, limit = 20) => listed.all({ conversation: session, before, limit }).map(infoOf),
    wait: (id: string, holder: string, reasons: WaitReason[]) =>
      void waited.run({
        id,
        holder,
        status: reasons.length ? 'waiting' : 'running',
        waiting: reasons.length ? JSON.stringify(reasons) : null,
      }),
    step(id: string, holder: string) {
      if (!stepped.run({ id, holder }).changes) throw new Error('Turn ownership changed')
    },
    thread(id: string, holder: string, thread: string) {
      if (!threaded.run({ id, holder, thread }).changes) throw new Error('Turn ownership changed')
    },
    usage: (id: string, usage: Usage) => void used.run({ id, usage: JSON.stringify(usage) }),
    partial: (id: string, holder: string, message: Message | undefined) => unlessBusy(() => written.run({ id, holder, partial: message ? JSON.stringify(message) : null })) !== undefined,
    outputs: (id: string, holder: string, outputs: Map<string, string>) => void unlessBusy(() => outputted.run({ id, holder, outputs: JSON.stringify(Object.fromEntries(outputs)) })),
    finish: (id: string, holder: string, { status, stopReason, error, detail }: Ending) =>
      finished.run({
        id,
        holder,
        status,
        stopReason,
        error: error ?? null,
        detail: detail ?? null,
        ended: Date.now(),
      }).changes > 0,
    renew: (holder: string, lease: number) => unlessBusy(() => renewed.all({ holder, lease })),
    cancel: (id: string) => void cancelled.run({ id }),
    foreign: (holder: string) => foreign.all({ holder }),
    expired: (holder: string) => expired.all({ holder, now: Date.now() }),
    stale(id: string, holder: string) {
      const row = stale.get({ id, holder, now: Date.now() })
      return row ? staleOf(row) : undefined
    },
    lose: (id: string) => lost.run({ id, now: Date.now() }).changes > 0,
    handOver: (id: string, holder: string) => handedOver.run({ id, holder, now: Date.now() }).changes > 0,
    adopt(id: string, holder: string, lease: number) {
      const row = adopted.get({ id, holder, lease, now: Date.now() })
      return row ? infoOf(row) : undefined
    },
    remove: (session: string) => void removed.run({ conversation: session }),
  }
}

type TurnStore = ReturnType<typeof createTurnStore>

export { createTurnStore }
export type { Ending, NewTurn, Stale, TurnStore }
