import { readHistory } from '@sand/chats/contract'
import { createLedger } from '@sand/ledger/contract'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { carriedReader, matchReader } from '../src/paging/carried'
import { parseRow, rowsById } from '../src/paging/rows'
import { migrateChats } from '../src/schema'

test('legacy turns identify their own prompt, not messages delivered later in the same turn', () => {
  using db = new Database(':memory:', { strict: true })
  const ledger = createLedger(db)
  db.exec(`insert into schema values ('chats', 13);
    create table entries (id text primary key, session text, parent text, at integer, type text, data text, seq integer, turn text, client_request_id text);
    create table turns (id text primary key, prompt text, origin text);
    insert into turns values ('one', 'ask', 'user'), ('two', 'notice', 'wake');`)
  const insert = db.query("insert into entries (id, session, at, type, data, seq, turn) values (?, 'chat', 1, 'message', ?, ?, ?)")
  const ids = ['ask', 'steer', 'notice']
  for (const [index, id] of ids.entries()) {
    const message = { role: 'user', content: [{ type: 'text', text: id }] }
    insert.run(id, JSON.stringify(message), index + 1, id === 'notice' ? 'two' : 'one')
  }
  migrateChats(ledger)
  const entries = rowsById(db)(ids)
  expect(readHistory(entries, {}).items.map(item => item.text)).toEqual(ids)
  expect(readHistory(entries, { view: 'requests' }).items.map(item => item.text)).toEqual(['ask'])
})

test('parseRow and rowsById fall back cleanly on corrupted JSON data', () => {
  const db = new Database(':memory:', { strict: true })
  migrateChats(createLedger(db))
  db.query('insert into entries (id, session, parent, at, type, data, seq) values (?, ?, ?, ?, ?, ?, ?)').run(
    'e-bad',
    's1',
    null,
    1,
    'message',
    '{not-valid-json',
    1,
  )
  const load = rowsById(db)
  const [row] = load(['e-bad'])
  expect(row?.id).toBe('e-bad')
  expect(row?.data).toEqual({})
  expect(parseRow({ id: 'x', session: 's1', parent: null, at: 1, type: 'message', data: '{broken', seq: 1, turn: null, clientRequestId: null, promptOrigin: null }).data).toEqual({})
  db.close()
})

test('carriedReader and matchReader terminate when entries contain a parent cycle', () => {
  const db = new Database(':memory:', { strict: true })
  migrateChats(createLedger(db))
  const insert = db.query('insert into entries (id, session, parent, at, type, data, seq) values (?, ?, ?, ?, ?, ?, ?)')
  insert.run('a', 's1', 'b', 1, 'message', '{"role":"user","content":[]}', 1)
  insert.run('b', 's1', 'a', 2, 'settings', '{"model":"m1"}', 2)

  const carried = carriedReader(db)('s1', 'a', ['settings'])
  const latest = matchReader(db, 'latest')('s1', 'a', 'settings')
  expect(matchReader(db, 'first')('s1', 'a', 'settings')).toBeUndefined()
  expect(carried.length).toBe(1)
  expect(latest?.id).toBe('b')
  db.close()
})
