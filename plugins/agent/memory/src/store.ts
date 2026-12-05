import type { Ledger } from '@sand/ledger/contract'
import type { Entry, EntryKind, EntrySource, EntryStatus, MemoryRef } from './contract'
import { nextVersion } from './entry'

interface Row {
  id: string
  kind: EntryKind
  topic: string
  text: string
  source: EntrySource
  created: number
  updated: number
  verified_at: number
  ttl_days: number | null
  supersedes: string | null
  conflicts: string | null
  status: EntryStatus
  trigger_path: string | null
  trigger_hash: string | null
  tasks: string
}

interface Placed extends Row {
  space: string
  owner: string
}

interface HistoryRow {
  seq: number
  entry: string
  change: string
  before: string | null
}

type Bound = { space: string; id: string }

type Keyed = Bound & { entry: string }

const HISTORY_KEPT = 20
const MOST_FOUND = 12
const PURGED_KEPT_MS = 365 * 86_400_000

const MIGRATIONS = [
  [
    `create table memory_entries (
      id text not null,
      space text not null,
      owner text not null,
      kind text not null,
      topic text not null,
      text text not null,
      source text not null,
      created integer not null,
      updated integer not null,
      verified_at integer not null,
      ttl_days integer,
      supersedes text,
      conflicts text,
      status text not null,
      trigger_path text,
      trigger_hash text,
      tasks text not null,
      primary key (space, owner, id)
    )`,
    'create index memory_entries_pending on memory_entries (status)',
    `create virtual table memory_search using fts5(topic, text, content='memory_entries', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2')`,
    `create trigger memory_entries_insert after insert on memory_entries begin
      insert into memory_search (rowid, topic, text) values (new.rowid, new.topic, new.text);
    end`,
    `create trigger memory_entries_delete after delete on memory_entries begin
      insert into memory_search (memory_search, rowid, topic, text) values ('delete', old.rowid, old.topic, old.text);
    end`,
    `create trigger memory_entries_update after update on memory_entries begin
      insert into memory_search (memory_search, rowid, topic, text) values ('delete', old.rowid, old.topic, old.text);
      insert into memory_search (rowid, topic, text) values (new.rowid, new.topic, new.text);
    end`,
    `create table memory_history (
      seq integer primary key,
      space text not null,
      owner text not null,
      entry text not null,
      change text not null,
      before text
    )`,
    'create index memory_history_entry on memory_history (space, owner, entry, seq)',
    'create index memory_history_change on memory_history (space, owner, change)',
    `create table memory_purged (
      space text not null,
      owner text not null,
      id text not null,
      at integer not null,
      primary key (space, owner, id)
    )`,
    `create table memory_refs (
      space text not null,
      owner text not null,
      etag integer not null,
      primary key (space, owner)
    )`,
  ],
]

const entryOf = (row: Row): Entry => ({
  id: row.id,
  kind: row.kind,
  topic: row.topic,
  text: row.text,
  source: row.source,
  created: row.created,
  updated: row.updated,
  verifiedAt: row.verified_at,
  ttlDays: row.ttl_days,
  supersedes: row.supersedes,
  conflicts: row.conflicts,
  status: row.status,
  trigger: row.trigger_path === null || row.trigger_hash === null ? null : { path: row.trigger_path, hash: row.trigger_hash },
  tasks: JSON.parse(row.tasks),
})

const bound = ({ space, id }: MemoryRef): Bound => ({ space, id })

const rowOf = ({ space, id: owner }: MemoryRef, entry: Entry): Placed => ({
  space,
  owner,
  id: entry.id,
  kind: entry.kind,
  topic: entry.topic,
  text: entry.text,
  source: entry.source,
  created: entry.created,
  updated: entry.updated,
  verified_at: entry.verifiedAt,
  ttl_days: entry.ttlDays,
  supersedes: entry.supersedes,
  conflicts: entry.conflicts,
  status: entry.status,
  trigger_path: entry.trigger?.path ?? null,
  trigger_hash: entry.trigger?.hash ?? null,
  tasks: JSON.stringify(entry.tasks),
})

const matchOf = (query: string) =>
  [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].map(word => `"${word}"*`).join(' OR ')

const openStore = (ledger: Ledger) => {
  ledger.migrate('memory', MIGRATIONS)
  const { db, tx } = ledger
  const all = db.query<Row, Bound>('select * from memory_entries where space = $space and owner = $id order by rowid')
  const one = db.query<Row, Keyed>('select * from memory_entries where space = $space and owner = $id and id = $entry')
  const put = db.query(
    `insert into memory_entries (id, space, owner, kind, topic, text, source, created, updated, verified_at, ttl_days, supersedes, conflicts, status, trigger_path, trigger_hash, tasks)
     values ($id, $space, $owner, $kind, $topic, $text, $source, $created, $updated, $verified_at, $ttl_days, $supersedes, $conflicts, $status, $trigger_path, $trigger_hash, $tasks)
     on conflict (space, owner, id) do update set kind = excluded.kind, topic = excluded.topic, text = excluded.text, source = excluded.source, created = excluded.created,
       updated = excluded.updated, verified_at = excluded.verified_at, ttl_days = excluded.ttl_days, supersedes = excluded.supersedes, conflicts = excluded.conflicts,
       status = excluded.status, trigger_path = excluded.trigger_path, trigger_hash = excluded.trigger_hash, tasks = excluded.tasks`,
  )
  const etagOf = db.query<{ etag: number }, Bound>('select etag from memory_refs where space = $space and owner = $id')
  const bump = db.query<{ etag: number }, Bound>(
    'insert into memory_refs (space, owner, etag) values ($space, $id, 1) on conflict (space, owner) do update set etag = etag + 1 returning etag',
  )
  const owners = db.query<{ owner: string }, { space: string }>('select distinct owner from memory_entries where space = $space')
  const pendingRefs = db.query<MemoryRef, []>(
    `select distinct space, owner as id from memory_entries
     where status in ('candidate', 'stale') or (status = 'active' and (trigger_path is not null or ttl_days is not null))`,
  )
  const found = db.query<Row, { space: string; id: string; match: string }>(
    `select e.* from memory_search s join memory_entries e on e.rowid = s.rowid
     where memory_search match $match and e.space = $space and e.owner = $id and e.status != 'retired' order by s.rank limit ${MOST_FOUND}`,
  )
  const remember = db.query('insert into memory_history (space, owner, entry, change, before) values ($space, $id, $entry, $change, $before)')
  const prune = db.query(
    `delete from memory_history where space = $space and owner = $id and entry = $entry and seq not in
       (select seq from memory_history where space = $space and owner = $id and entry = $entry order by seq desc limit ${HISTORY_KEPT})`,
  )
  const lastChange = db.query<{ change: string }, Keyed>(
    'select change from memory_history where space = $space and owner = $id and entry = $entry order by seq desc limit 1',
  )
  const changeRows = db.query<HistoryRow, Bound & { change: string }>(
    'select * from memory_history where space = $space and owner = $id and change = $change order by seq',
  )
  const forgetRow = db.query('delete from memory_history where seq = $seq')
  const markPurged = db.query(
    `insert into memory_purged (space, owner, id, at) select space, owner, id, $now from memory_entries where status = 'retired' and updated < $cutoff
     on conflict (space, owner, id) do nothing`,
  )
  const purgeHistory = db.query(
    `delete from memory_history where exists (select 1 from memory_entries e where e.status = 'retired' and e.updated < $cutoff
       and e.space = memory_history.space and e.owner = memory_history.owner and e.id = memory_history.entry)`,
  )
  const purgeEntries = db.query<{ id: string }, { cutoff: number }>("delete from memory_entries where status = 'retired' and updated < $cutoff returning id")
  const expirePurged = db.query('delete from memory_purged where at < $expired')
  const purgedIds = db.query<{ id: string }, Bound>('select id from memory_purged where space = $space and owner = $id')
  const dropEntries = db.query('delete from memory_entries where space = $space and owner = $id')
  const dropHistory = db.query('delete from memory_history where space = $space and owner = $id')
  const dropPurged = db.query('delete from memory_purged where space = $space and owner = $id')
  const dropRef = db.query('delete from memory_refs where space = $space and owner = $id')

  const keyed = (ref: MemoryRef, entry: string): Keyed => ({ ...bound(ref), entry })

  const record = (ref: MemoryRef, entries: Entry[], change: string) => {
    for (const entry of entries) {
      const before = one.get(keyed(ref, entry.id))
      remember.run({ ...keyed(ref, entry.id), change, before: before ? JSON.stringify(entryOf(before)) : null })
      prune.run(keyed(ref, entry.id))
      put.run({ ...rowOf(ref, entry) })
    }
  }

  const stillLast = (ref: MemoryRef, { entry, change }: HistoryRow) => lastChange.get(keyed(ref, entry))?.change === change

  const restoredOf = (ref: MemoryRef, { entry, before }: HistoryRow, now: number): Entry | undefined => {
    const current = one.get(keyed(ref, entry))
    if (!current) return undefined
    const previous: Entry = before ? JSON.parse(before) : { ...entryOf(current), status: 'retired' }
    return { ...previous, updated: nextVersion(current.updated, now) }
  }

  const bumped = (ref: MemoryRef) => String(bump.get(bound(ref))!.etag)

  return {
    entries: (ref: MemoryRef) => all.all(bound(ref)).map(entryOf),
    etag: (ref: MemoryRef) => String(etagOf.get(bound(ref))?.etag ?? 0),
    owners: (space: string) => owners.all({ space }).map(row => row.owner),
    pending: () => pendingRefs.all(),
    purged: (ref: MemoryRef) => new Set(purgedIds.all(bound(ref)).map(row => row.id)),
    search: (ref: MemoryRef, query: string) => {
      const match = matchOf(query)
      return match ? found.all({ ...ref, match }).map(entryOf) : []
    },
    apply: (ref: MemoryRef, entries: Entry[], change: string) =>
      tx(() => {
        record(ref, entries, change)
        return bumped(ref)
      }),
    undo: (ref: MemoryRef, entry: string, now: number) =>
      tx(() => {
        const change = lastChange.get(keyed(ref, entry))?.change
        if (!change) return undefined
        const undoable = changeRows.all({ ...bound(ref), change }).filter(row => stillLast(ref, row))
        const restored = undoable.flatMap(row => restoredOf(ref, row, now) ?? [])
        for (const previous of restored) put.run({ ...rowOf(ref, previous) })
        for (const { seq } of undoable) forgetRow.run({ seq })
        return { restored, etag: bumped(ref) }
      }),
    purge: (cutoff: number, now: number) =>
      tx(() => {
        markPurged.run({ cutoff, now })
        purgeHistory.run({ cutoff })
        expirePurged.run({ expired: now - PURGED_KEPT_MS })
        return purgeEntries.all({ cutoff }).length
      }),
    forget: (ref: MemoryRef) =>
      tx(() => {
        dropHistory.run(bound(ref))
        dropEntries.run(bound(ref))
        dropPurged.run(bound(ref))
        dropRef.run(bound(ref))
      }),
  }
}

type Store = ReturnType<typeof openStore>

export { openStore, type Store }
