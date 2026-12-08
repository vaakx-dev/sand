import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { carriedReader, latestReader } from '../src/paging/carried'
import { parseRow, rowsById } from '../src/paging/rows'

const schema = `
create table entries (
  id text primary key,
  session text not null,
  parent text,
  at integer not null,
  type text not null,
  data text not null,
  size integer,
  seq integer,
  turn text
);
`

test('parseRow and rowsById fall back cleanly on corrupted JSON data', () => {
  const db = new Database(':memory:', { strict: true })
  db.exec(schema)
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
  expect(parseRow({ id: 'x', session: 's1', parent: null, at: 1, type: 'message', data: '{broken', seq: 1, turn: null }).data).toEqual({})
  db.close()
})

test('carriedReader and latestReader terminate when entries contain a parent cycle', () => {
  const db = new Database(':memory:', { strict: true })
  db.exec(schema)
  const insert = db.query('insert into entries (id, session, parent, at, type, data, seq) values (?, ?, ?, ?, ?, ?, ?)')
  insert.run('a', 's1', 'b', 1, 'message', '{"role":"user","content":[]}', 1)
  insert.run('b', 's1', 'a', 2, 'settings', '{"model":"m1"}', 2)

  const carried = carriedReader(db)('s1', 'a', ['settings'])
  const latest = latestReader(db)('s1', 'a', 'settings')
  expect(carried.length).toBe(1)
  expect(latest?.id).toBe('b')
  db.close()
})
