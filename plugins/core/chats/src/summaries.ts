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
  removed: Map<string, number>
  sorted: TrackedSummary[]
}

const allSql = `select ${summaryColumns}, coalesce(ch.seq, 0) as seq from chats c left join changes ch on ch.session = c.id`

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

  const rebuild = (epoch: string, seq: number): CacheState => {
    const byId = new Map<string, TrackedSummary>()
    for (const row of all.all()) {
      const tracked = toTracked(row)
      byId.set(tracked.summary.id, tracked)
    }
    const removed = new Map<string, number>()
    for (const row of gone.all({ since: -1 })) removed.set(row.id, row.seq)
    const sorted = [...byId.values()].sort(byUpdatedDesc)
    return { epoch, seq, sync: `${epoch}.${seq}`, byId, removed, sorted }
  }

  const patch = (current: CacheState, seq: number): CacheState => {
    for (const row of changed.all({ since: current.seq })) {
      const tracked = toTracked(row)
      current.byId.set(tracked.summary.id, tracked)
      current.removed.delete(tracked.summary.id)
    }
    for (const row of gone.all({ since: current.seq })) {
      current.byId.delete(row.id)
      current.removed.set(row.id, row.seq)
    }
    current.sorted = [...current.byId.values()].sort(byUpdatedDesc)
    current.seq = seq
    current.sync = `${current.epoch}.${seq}`
    return current
  }

  const refresh = (): CacheState => {
    const epoch = epochOf.get()?.epoch ?? ''
    const seq = latest.get()!.seq
    if (!state || state.epoch !== epoch || seq < state.seq) {
      state = rebuild(epoch, seq)
      return state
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
    const removed: { id: string; seq: number }[] = []
    for (const [id, removedSeq] of current.removed) {
      if (removedSeq > since) removed.push({ id, seq: removedSeq })
    }
    removed.sort((a, b) => a.seq - b.seq)
    return { sessions, removed: removed.map(entry => entry.id), sync: current.sync, delta: true }
  }

  return { list, synced }
}

export { childSummaries, summaryIndex }
