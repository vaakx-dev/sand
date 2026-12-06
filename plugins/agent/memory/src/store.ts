import type { Ledger } from '@sand/ledger/contract'
import type { Entry, EntryKind, EntrySource, EntryStatus } from './contract'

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
  agent_id: string
}

type AgentKey = { agent_id: string }

type EntryKey = AgentKey & { entry: string }

const HISTORY_KEPT = 20
const MOST_FOUND = 12
const PURGED_KEPT_MS = 365 * 86_400_000

const SEARCH_SCHEMA = [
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
]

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
    ...SEARCH_SCHEMA,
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
  [
    'drop trigger if exists memory_entries_insert',
    'drop trigger if exists memory_entries_delete',
    'drop trigger if exists memory_entries_update',
    'drop table if exists memory_search',
    `create table memory_entries_next (
      id text not null,
      agent_id text not null,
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
      primary key (agent_id, id)
    )`,
    `insert into memory_entries_next (id, agent_id, kind, topic, text, source, created, updated, verified_at, ttl_days, supersedes, conflicts, status, trigger_path, trigger_hash, tasks)
      select id, owner, kind, topic, text, source, created, updated, verified_at, ttl_days, supersedes, conflicts, status, trigger_path, trigger_hash, tasks
      from memory_entries where space != 'project'
      on conflict (agent_id, id) do nothing`,
    'drop table memory_entries',
    'alter table memory_entries_next rename to memory_entries',
    ...SEARCH_SCHEMA,
    `insert into memory_search(memory_search) values('rebuild')`,
    `create table memory_history_next (
      seq integer primary key,
      agent_id text not null,
      entry text not null,
      change text not null,
      before text
    )`,
    `insert into memory_history_next (seq, agent_id, entry, change, before)
      select seq, owner, entry, change, before
      from memory_history where space != 'project'`,
    'drop table memory_history',
    'alter table memory_history_next rename to memory_history',
    'create index memory_history_entry on memory_history (agent_id, entry, seq)',
    'create index memory_history_change on memory_history (agent_id, change)',
    `create table memory_purged_next (
      agent_id text not null,
      id text not null,
      at integer not null,
      primary key (agent_id, id)
    )`,
    `insert into memory_purged_next (agent_id, id, at)
      select owner, id, at
      from memory_purged where space != 'project'
      on conflict (agent_id, id) do nothing`,
    'drop table memory_purged',
    'alter table memory_purged_next rename to memory_purged',
    `create table memory_refs_next (
      agent_id text not null,
      etag integer not null,
      primary key (agent_id)
    )`,
    `insert into memory_refs_next (agent_id, etag)
      select owner, etag
      from memory_refs where space != 'project'
      on conflict (agent_id) do nothing`,
    'drop table memory_refs',
    'alter table memory_refs_next rename to memory_refs',
  ],
]

function entryOf(row: Row): Entry {
  return {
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
  }
}

function rowOf(agentId: string, entry: Entry): Placed {
  return {
    agent_id: agentId,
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
  }
}

function matchOf(query: string): string {
  return [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].map(word => `"${word}"*`).join(' OR ')
}

function openStore(ledger: Ledger) {
  ledger.migrate('memory', MIGRATIONS)
  const { db, tx } = ledger
  const all = db.query<Row, AgentKey>('select * from memory_entries where agent_id = $agent_id order by rowid')
  const one = db.query<Row, EntryKey>('select * from memory_entries where agent_id = $agent_id and id = $entry')
  const put = db.query(
    `insert into memory_entries (id, agent_id, kind, topic, text, source, created, updated, verified_at, ttl_days, supersedes, conflicts, status, trigger_path, trigger_hash, tasks)
     values ($id, $agent_id, $kind, $topic, $text, $source, $created, $updated, $verified_at, $ttl_days, $supersedes, $conflicts, $status, $trigger_path, $trigger_hash, $tasks)
     on conflict (agent_id, id) do update set kind = excluded.kind, topic = excluded.topic, text = excluded.text, source = excluded.source, created = excluded.created,
       updated = excluded.updated, verified_at = excluded.verified_at, ttl_days = excluded.ttl_days, supersedes = excluded.supersedes, conflicts = excluded.conflicts,
       status = excluded.status, trigger_path = excluded.trigger_path, trigger_hash = excluded.trigger_hash, tasks = excluded.tasks`,
  )
  const etagOf = db.query<{ etag: number }, AgentKey>('select etag from memory_refs where agent_id = $agent_id')
  const bump = db.query<{ etag: number }, AgentKey>(
    'insert into memory_refs (agent_id, etag) values ($agent_id, 1) on conflict (agent_id) do update set etag = etag + 1 returning etag',
  )
  const pendingAgents = db.query<AgentKey, []>(
    `select distinct agent_id from memory_entries
     where status in ('candidate', 'stale') or (status = 'active' and (trigger_path is not null or ttl_days is not null))`,
  )
  const found = db.query<Row, AgentKey & { match: string }>(
    `select e.* from memory_search s join memory_entries e on e.rowid = s.rowid
     where memory_search match $match and e.agent_id = $agent_id and e.status != 'retired' order by s.rank limit ${MOST_FOUND}`,
  )
  const remember = db.query('insert into memory_history (agent_id, entry, change, before) values ($agent_id, $entry, $change, $before)')
  const prune = db.query(
    `delete from memory_history where agent_id = $agent_id and entry = $entry and seq not in
       (select seq from memory_history where agent_id = $agent_id and entry = $entry order by seq desc limit ${HISTORY_KEPT})`,
  )
  const markPurged = db.query(
    `insert into memory_purged (agent_id, id, at) select agent_id, id, $now from memory_entries where status = 'retired' and updated < $cutoff
     on conflict (agent_id, id) do nothing`,
  )
  const purgeHistory = db.query(
    `delete from memory_history where exists (select 1 from memory_entries e where e.status = 'retired' and e.updated < $cutoff
       and e.agent_id = memory_history.agent_id and e.id = memory_history.entry)`,
  )
  const purgeEntries = db.query<{ id: string }, { cutoff: number }>("delete from memory_entries where status = 'retired' and updated < $cutoff returning id")
  const expirePurged = db.query('delete from memory_purged where at < $expired')
  const dropEntries = db.query('delete from memory_entries where agent_id = $agent_id')
  const dropHistory = db.query('delete from memory_history where agent_id = $agent_id')
  const dropPurged = db.query('delete from memory_purged where agent_id = $agent_id')
  const dropRef = db.query('delete from memory_refs where agent_id = $agent_id')

  const key = (agentId: string): AgentKey => ({ agent_id: agentId })
  const entryKey = (agentId: string, entry: string): EntryKey => ({ agent_id: agentId, entry })

  const record = (agentId: string, entries: Entry[], change: string) => {
    for (const entry of entries) {
      const before = one.get(entryKey(agentId, entry.id))
      remember.run({ ...entryKey(agentId, entry.id), change, before: before ? JSON.stringify(entryOf(before)) : null })
      prune.run(entryKey(agentId, entry.id))
      put.run({ ...rowOf(agentId, entry) })
    }
  }

  return {
    entries: (agentId: string) => all.all(key(agentId)).map(entryOf),
    etag: (agentId: string) => String(etagOf.get(key(agentId))?.etag ?? 0),
    pending: () => pendingAgents.all().map(row => row.agent_id),
    search: (agentId: string, query: string) => {
      const match = matchOf(query)
      return match ? found.all({ agent_id: agentId, match }).map(entryOf) : []
    },
    apply: (agentId: string, entries: Entry[], change: string) =>
      tx(() => {
        record(agentId, entries, change)
        return String(bump.get(key(agentId))!.etag)
      }),
    purge: (cutoff: number, now: number) =>
      tx(() => {
        markPurged.run({ cutoff, now })
        purgeHistory.run({ cutoff })
        expirePurged.run({ expired: now - PURGED_KEPT_MS })
        return purgeEntries.all({ cutoff }).length
      }),
    forget: (agentId: string) =>
      tx(() => {
        const bound = key(agentId)
        dropHistory.run(bound)
        dropEntries.run(bound)
        dropPurged.run(bound)
        dropRef.run(bound)
      }),
  }
}

type Store = ReturnType<typeof openStore>

export { openStore, type Store }
