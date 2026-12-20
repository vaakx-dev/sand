import { phase } from '@sand/ledger/contract'
import type { Database } from 'bun:sqlite'
import type { SessionSummary, SyncedSummaries } from './contract'
import { chatOf, chatsOf, summaryColumns, type ChatRow } from './rows'

type TrackedRow = ChatRow<SessionSummary> & { seq: number }

interface TrackedSummary {
  summary: SessionSummary
  seq: number
}

interface CacheState {
  epoch: string
  seq: number
  sync: string
  byId: Map<string, TrackedSummary>
  sorted: TrackedSummary[]
}

const allSql = `select ${summaryColumns}, coalesce(ch.seq, 0) as seq from chats c left join changes ch on ch.session = c.id order by coalesce(c.updated, c.created) desc`

const changedSql = `select ${summaryColumns}, ch.seq as seq from changes ch join chats c on c.id = ch.session
  where ch.seq > $since`

const removedSql = `select ch.session as id, ch.seq from changes ch left join chats c on c.id = ch.session
  where ch.seq > $since and c.id is null
  order by ch.seq`

const parse = (token: string | null, epoch: string) => {
  const [from, seq] = (token ?? '').split('.')
  const value = Number(seq)
  return from === epoch && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

const toTracked = ({ seq, ...row }: TrackedRow): TrackedSummary => ({ summary: chatOf<SessionSummary>(row), seq })

const byUpdatedDesc = (a: TrackedSummary, b: TrackedSummary) => b.summary.updated - a.summary.updated

const childSummaries = (db: Database) => {
  const of = db.query<ChatRow<SessionSummary>, { parent: string }>(`select ${summaryColumns} from chats c where c.parent = $parent order by c.created`)
  return (parent: string) => chatsOf(of.all({ parent }))
}

const summaryIndex = (db: Database) => {
  const epochOf = db.query<{ epoch: string }, []>('select epoch from sync where id = 1')
  const latest = db.query<{ seq: number }, []>('select coalesce(max(seq), 0) as seq from changes')
  const all = db.query<TrackedRow, []>(allSql)
  const changed = db.query<TrackedRow, { since: number }>(changedSql)
  const gone = db.query<{ id: string; seq: number }, { since: number }>(removedSql)
  let state: CacheState | undefined

  function* rebuild(epoch: string, seq: number, rows = all) {
    const finish = phase('chats.summaries')
    const byId = new Map<string, TrackedSummary>()
    const sorted: TrackedSummary[] = []
    for (const row of rows.iterate()) {
      const tracked = toTracked(row)
      byId.set(tracked.summary.id, tracked)
      sorted.push(tracked)
      if (sorted.length % 512 === 0) yield
    }
    state = { epoch, seq, sync: `${epoch}.${seq}`, byId, sorted }
    finish(sorted.length)
  }

  const warm = async () => {
    const statement = db.prepare<TrackedRow, []>(allSql)
    try {
      const rows = rebuild(epochOf.get()?.epoch ?? '', latest.get()!.seq, statement)
      while (!rows.next().done) await new Promise<void>(resolve => setImmediate(resolve))
    } finally {
      statement.finalize()
    }
  }

  const patch = (current: CacheState, seq: number): CacheState => {
    const updated: TrackedSummary[] = []
    for (const row of changed.all({ since: current.seq })) {
      const tracked = toTracked(row)
      current.byId.set(tracked.summary.id, tracked)
      updated.push(tracked)
    }
    for (const row of gone.all({ since: current.seq })) {
      current.byId.delete(row.id)
    }
    updated.sort(byUpdatedDesc)
    const sorted: TrackedSummary[] = []
    let next = 0
    for (const entry of current.sorted) {
      if (current.byId.get(entry.summary.id) !== entry) continue
      while (next < updated.length && byUpdatedDesc(updated[next]!, entry) < 0) sorted.push(updated[next++]!)
      sorted.push(entry)
    }
    current.sorted = sorted.concat(updated.slice(next))
    current.seq = seq
    current.sync = `${current.epoch}.${seq}`
    return current
  }

  const refresh = (): CacheState => {
    const epoch = epochOf.get()?.epoch ?? ''
    const seq = latest.get()!.seq
    if (!state || state.epoch !== epoch || seq < state.seq) {
      const rows = rebuild(epoch, seq)
      while (!rows.next().done) continue
      return state!
    }
    if (seq > state.seq) state = patch(state, seq)
    return state
  }

  const list = () => refresh().sorted.map(entry => entry.summary)

  const synced = (token: string | null, active: string[]): SyncedSummaries => {
    const current = refresh()
    const since = parse(token, current.epoch)
    if (since === undefined) {
      return { sessions: current.sorted.map(entry => entry.summary), removed: [], sync: current.sync, delta: false }
    }
    const activeSet = active.length ? new Set(active) : undefined
    if (since >= current.seq) {
      const sessions = activeSet
        ? [...activeSet]
            .map(id => current.byId.get(id))
            .filter((entry): entry is TrackedSummary => entry !== undefined)
            .sort(byUpdatedDesc)
            .map(entry => entry.summary)
        : []
      return { sessions, removed: [], sync: current.sync, delta: true }
    }
    const sessions: SessionSummary[] = []
    for (const entry of current.sorted) {
      if (entry.seq > since || activeSet?.has(entry.summary.id)) sessions.push(entry.summary)
    }
    const removed = gone.all({ since })
    return { sessions, removed: removed.map(entry => entry.id), sync: current.sync, delta: true }
  }

  return { list, synced, warm }
}

export { childSummaries, summaryIndex }
