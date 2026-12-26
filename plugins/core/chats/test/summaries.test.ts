import { createLedger } from '@sand/ledger/contract'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { summaryColumns } from '../src/rows'
import { migrateChats } from '../src/schema'
import { childSummaries, summaryIndex } from '../src/summaries'

const V5_SCHEMA = [
  `create table chats (
    id text primary key,
    created integer not null,
    cwd text not null,
    project text,
    head text,
    kind text not null,
    parent text,
    origin text,
    title text not null default '',
    talked integer not null default 0,
    seen integer not null default 1,
    pinned integer not null default 0,
    archived integer,
    snoozed integer,
    position real
  )`,
  'create table entries (id text primary key, session text not null, parent text, at integer not null, type text not null, data text not null, size integer, seq integer, turn text)',
  'create index chats_parent on chats (parent)',
  'create index entries_session_type_at on entries (session, type, at)',
  'create index entries_session_seq on entries (session, seq)',
  'create table changes (seq integer primary key autoincrement, session text not null unique)',
  'create table sync (id integer primary key check (id = 1), epoch text not null)',
  "insert into sync (id, epoch) values (1, 'test-epoch')",
  'create trigger changes_chat_created after insert on chats begin insert or replace into changes (session) values (new.id); end',
  'create trigger changes_chat_updated after update on chats begin insert or replace into changes (session) values (new.id); end',
]

function createV5Db() {
  const db = new Database(':memory:', { strict: true })
  db.run('create table schema (owner text primary key, version integer not null)')
  for (const sql of V5_SCHEMA) db.run(sql)
  db.run("insert into schema (owner, version) values ('chats', 5)")
  return db
}

test('migration finds root forks per chat and keeps split points current as children move or disappear', () => {
  using db = createV5Db()
  db.run(`insert into entries (id, session, parent, at, type, data) values
    ('one', 'chat', null, 1, 'message', '{}'),
    ('two', 'chat', null, 2, 'message', '{}'),
    ('reply', 'chat', 'one', 3, 'message', '{}'),
    ('other', 'another', null, 4, 'message', '{}')`)
  migrateChats(createLedger(db))
  const splits = db.query('select session, parent from entry_splits')
  expect(splits.all()).toEqual([{ session: 'chat', parent: null }])

  db.run("update entries set parent = 'one' where id = 'two'")
  expect(splits.all()).toEqual([{ session: 'chat', parent: 'one' }])
  db.run("insert into entries (id, session, parent, at, type, data) values ('third', 'chat', 'one', 5, 'message', '{}')")
  db.run("delete from entries where id = 'two'")
  expect(splits.all()).toEqual([{ session: 'chat', parent: 'one' }])
  db.run("delete from entries where id = 'third'")
  expect(splits.all()).toEqual([])
  db.run("insert into entries (id, session, parent, at, type, data) values ('new', 'chat', null, 6, 'message', '{}')")
  expect(splits.all()).toEqual([{ session: 'chat', parent: null }])
})

function legacySummaries(db: Database) {
  return db
    .query<{ id: string; updated: number; messages: number }, []>(
      `select c.id,
        coalesce((select max(at) from entries e where e.session = c.id and e.type != 'system'), c.created) as updated,
        (select count(*) from entries e where e.session = c.id and e.type = 'message') as messages
       from chats c
       order by c.id`,
    )
    .all()
}

test('v6 migration backfills updated and messages with exact parity and triggers maintain them on insert, update, and delete', () => {
  const db = createV5Db()
  try {
    const insertChat = db.query(
      'insert into chats (id, created, cwd, kind) values ($id, $created, $cwd, $kind)',
    )
    const insertEntry = db.query(
      "insert into entries (id, session, parent, at, type, data, seq) values ($id, $session, null, $at, $type, '{}', $seq)",
    )

    insertChat.run({ id: 'empty', created: 1000, cwd: '/a', kind: 'thread' })
    insertChat.run({ id: 'sys-only', created: 2000, cwd: '/a', kind: 'thread' })
    insertChat.run({ id: 'mixed', created: 3000, cwd: '/a', kind: 'thread' })
    insertChat.run({ id: 'backdated', created: 5000, cwd: '/a', kind: 'thread' })

    insertEntry.run({ id: 'e1', session: 'sys-only', at: 2500, type: 'system', seq: 1 })
    insertEntry.run({ id: 'e2', session: 'mixed', at: 3100, type: 'message', seq: 1 })
    insertEntry.run({ id: 'e3', session: 'mixed', at: 3400, type: 'settings', seq: 2 })
    insertEntry.run({ id: 'e4', session: 'mixed', at: 3200, type: 'message', seq: 3 })
    insertEntry.run({ id: 'e5', session: 'mixed', at: 9999, type: 'system', seq: 4 })
    insertEntry.run({ id: 'e6', session: 'backdated', at: 4000, type: 'message', seq: 1 })

    const before = legacySummaries(db)
    migrateChats(createLedger(db))

    const index = summaryIndex(db)
    const after = index
      .list()
      .map(({ id, updated, messages }) => ({ id, updated, messages }))
      .sort((a, b) => a.id.localeCompare(b.id))
    expect(after).toEqual(before)

    insertEntry.run({ id: 'e7', session: 'mixed', at: 4100, type: 'message', seq: 5 })
    insertEntry.run({ id: 'e8', session: 'mixed', at: 99999, type: 'system', seq: 6 })
    expect(index.list().find(chat => chat.id === 'mixed')).toMatchObject({ updated: 4100, messages: 3 })

    db.run("delete from entries where id = 'e7'")
    expect(index.list().find(chat => chat.id === 'mixed')).toMatchObject({ updated: 3400, messages: 2 })

    db.run("update entries set type = 'message', at = 3600 where id = 'e3'")
    expect(index.list().find(chat => chat.id === 'mixed')).toMatchObject({ updated: 3600, messages: 3 })

    db.run("delete from entries where session = 'backdated'")
    expect(index.list().find(chat => chat.id === 'backdated')).toMatchObject({ updated: 5000, messages: 0 })

    const finalIndex = index
      .list()
      .map(({ id, updated, messages }) => ({ id, updated, messages }))
      .sort((a, b) => a.id.localeCompare(b.id))
    expect(finalIndex).toEqual(legacySummaries(db))
  } finally {
    db.close()
  }
})

test('summary queries avoid scanning entries and incremental changedSql is driven by changes PK', () => {
  const db = new Database(':memory:', { strict: true })
  try {
    migrateChats(createLedger(db))

    const planOf = (sql: string) =>
      db
        .query<{ detail: string }, []>(`explain query plan ${sql}`)
        .all()
        .map(row => row.detail)

    const allPlan = planOf(`select ${summaryColumns}, coalesce(ch.seq, 0) as seq from chats c left join changes ch on ch.session = c.id`)
    const changedPlan = planOf(`select ${summaryColumns}, ch.seq as seq from changes ch join chats c on c.id = ch.session where ch.seq > 10`)
    const childPlan = planOf(`select ${summaryColumns} from chats c where c.parent = 'p1' order by c.created`)

    expect(allPlan.some(line => /\bentries\b/i.test(line))).toBe(false)
    expect(changedPlan.some(line => /\bentries\b/i.test(line))).toBe(false)
    expect(changedPlan.some(line => /SCAN c\b/i.test(line))).toBe(false)
    expect(changedPlan[0]).toMatch(/SEARCH ch USING INTEGER PRIMARY KEY/i)
    expect(changedPlan[1]).toMatch(/SEARCH c USING INDEX/i)
    expect(childPlan.some(line => /\bentries\b/i.test(line))).toBe(false)
    expect(childPlan[0]).toMatch(/SEARCH c USING INDEX chats_parent/i)

    const typePlan = planOf("select id, session, at from entries e where e.type = 'usage' order by e.at")
    expect(typePlan[0]).toMatch(/SEARCH e USING INDEX entries_type_at/i)
    expect(typePlan.some(line => /TEMP B-TREE/i.test(line))).toBe(false)

    db.run("insert into chats (id, created, cwd, kind, parent) values ('c1', 100, '/a', 'agent', 'p1')")
    expect(childSummaries(db)('p1')).toHaveLength(1)
  } finally {
    db.close()
  }
})
