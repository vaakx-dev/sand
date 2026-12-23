import { createLedger } from '@sand/ledger/contract'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { carriedReader, matchReader } from '../src/paging/carried'
import { parseRow, rowsById } from '../src/paging/rows'
import { migrateChats } from '../src/schema'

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
  expect(parseRow({ id: 'x', session: 's1', parent: null, at: 1, type: 'message', data: '{broken', seq: 1, turn: null, clientRequestId: null }).data).toEqual({})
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
