import { createLedger } from '@sand/ledger/contract'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import type { Entry } from '../src/contract'
import { openStore } from '../src/store'

const V1_SCHEMA = [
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
]

function seedV1(db: Database, botId: string, projectId: string) {
  const ledger = createLedger(db)
  ledger.migrate('memory', [V1_SCHEMA])

  const insertEntry = db.query(
    `insert into memory_entries (id, space, owner, kind, topic, text, source, created, updated, verified_at, ttl_days, supersedes, conflicts, status, trigger_path, trigger_hash, tasks)
     values ($id, $space, $owner, $kind, $topic, $text, $source, $created, $updated, $verified_at, null, null, null, $status, null, null, '[]')`,
  )
  insertEntry.run({
    id: 'bot-entry',
    space: 'bot',
    owner: botId,
    kind: 'rule',
    topic: 'deploy',
    text: 'Always run migrations before restarting services.',
    source: 'user',
    created: 100,
    updated: 100,
    verified_at: 100,
    status: 'candidate',
  })
  insertEntry.run({
    id: 'proj-entry',
    space: 'project',
    owner: projectId,
    kind: 'observation',
    topic: 'shared',
    text: 'Shared project memory that should not carry over.',
    source: 'agent',
    created: 100,
    updated: 100,
    verified_at: 100,
    status: 'active',
  })

  const insertHistory = db.query('insert into memory_history (space, owner, entry, change, before) values ($space, $owner, $entry, $change, null)')
  insertHistory.run({ space: 'bot', owner: botId, entry: 'bot-entry', change: 'c1' })
  insertHistory.run({ space: 'project', owner: projectId, entry: 'proj-entry', change: 'c2' })

  const insertPurged = db.query('insert into memory_purged (space, owner, id, at) values ($space, $owner, $id, $at)')
  insertPurged.run({ space: 'bot', owner: botId, id: 'old-bot-entry', at: 50 })
  insertPurged.run({ space: 'project', owner: projectId, id: 'old-proj-entry', at: 50 })

  const insertRef = db.query('insert into memory_refs (space, owner, etag) values ($space, $owner, $etag)')
  insertRef.run({ space: 'bot', owner: botId, etag: 7 })
  insertRef.run({ space: 'project', owner: projectId, etag: 3 })

  return ledger
}

function makeEntry(id: string, topic: string, text: string): Entry {
  return {
    id,
    kind: 'observation',
    topic,
    text,
    source: 'agent',
    created: 200,
    updated: 200,
    verifiedAt: 200,
    ttlDays: null,
    supersedes: null,
    conflicts: null,
    status: 'active',
    trigger: null,
    tasks: [],
  }
}

test('migrates v1 space/owner memory tables to agent_id, keeps bot memory searchable, and drops shared project rows', () => {
  const db = new Database(':memory:', { strict: true })
  const botId = 'clerk'
  const projectId = 'proj-1'
  const ledger = seedV1(db, botId, projectId)

  const store = openStore(ledger)

  expect(store.entries(botId)).toMatchObject([
    { id: 'bot-entry', topic: 'deploy', text: 'Always run migrations before restarting services.', status: 'candidate' },
  ])
  expect(store.etag(botId)).toBe('7')
  expect(store.search(botId, 'migrations')).toMatchObject([{ id: 'bot-entry' }])
  expect(store.pending()).toEqual([botId])

  expect(store.entries(projectId)).toEqual([])
  expect(store.etag(projectId)).toBe('0')
  expect(store.search(projectId, 'shared')).toEqual([])

  const nextEtag = store.apply(botId, [makeEntry('new-entry', 'backups', 'Verify nightly snapshots.')], 'c3')
  expect(nextEtag).toBe('8')
  expect(store.search(botId, 'snapshots')).toMatchObject([{ id: 'new-entry' }])

  store.forget(botId)
  expect(store.entries(botId)).toEqual([])
  expect(store.etag(botId)).toBe('0')
  expect(store.search(botId, 'migrations')).toEqual([])
  expect(store.pending()).toEqual([])

  db.close()
})
