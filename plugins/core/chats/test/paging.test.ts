import { createLedger } from '@sand/ledger/contract'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { createPaging } from '../src/paging'
import { migrateChats } from '../src/schema'

function history() {
  const db = new Database(':memory:', { strict: true })
  migrateChats(createLedger(db))
  return db
}

test('pages and carried settings follow the selected branch while expansion follows requested IDs within the chat', () => {
  using db = history()
  const paging = createPaging(db)
  expect(paging.page('chat', null)).toEqual({ entries: [], more: false })
  const insert = db.query("insert into entries(id, session, parent, at, type, data) values(?, ?, ?, 1, ?, '{}')")
  const ids = Array.from({ length: 200 }, (_, index) => `item-${index}`)
  for (const [index, id] of ids.entries()) insert.run(id, 'chat', ids[index - 1] ?? null, index ? 'message' : 'settings')
  insert.run('branch', 'chat', ids[49]!, 'settings')
  insert.run('foreign', 'other', null, 'settings')

  for (const end of [1, 29, 60, 200]) {
    const page = paging.page('chat', ids[end - 1]!, { entries: 30 })
    expect(page.entries.map(entry => entry.id)).toEqual(ids.slice(Math.max(0, end - 30), end))
    expect(page.more).toBe(end > 30)
  }
  const branch = paging.page('chat', 'branch', { entries: 3 })
  expect(branch.entries.map(entry => entry.id)).toEqual([...ids.slice(48, 50), 'branch'])
  expect(paging.latest('chat', 'branch', 'settings')?.id).toBe('branch')
  expect(paging.latest('chat', 'branch', 'message')?.id).toBe(ids[49])
  expect(paging.latest('chat', ids[199]!, 'settings')?.id).toBe(ids[0])
  expect(paging.latest('chat', ids[199]!, 'absent')).toBeUndefined()
  for (const count of [0, 1, 20, 200]) {
    const requested = ids.slice(0, count).reverse()
    expect(paging.rows('chat', requested).map(entry => entry.id)).toEqual(requested)
  }
  const repeated = paging.rows('chat', ['branch', 'foreign', 'missing', ids[0]!, 'branch'])
  expect(repeated.map(entry => entry.id)).toEqual(['branch', ids[0]!, 'branch'])
  expect(repeated[0]).toBe(repeated[2])
})

test('metadata remains available beyond ten thousand entries without crossing branches', () => {
  using db = history()
  db.run(`with recursive rows(n) as (values(1) union all select n + 1 from rows where n < 10010)
    insert into entries(id, session, parent, at, type, data)
    select n, 'chat', case when n > 1 then n - 1 end, n, case when n <= 2 then 'agent' else 'message' end, '{}' from rows`)
  db.run("insert into entries(id, session, parent, at, type, data) values('branch', 'chat', '1', 3, 'agent', '{}')")
  const paging = createPaging(db)
  expect(paging.first('chat', '10010', 'agent')?.id).toBe('1')
  expect(paging.latest('chat', '10010', 'agent')?.id).toBe('2')
  expect(paging.carried('chat', '10010', ['agent']).map(entry => entry.id)).toEqual(['2'])
  expect(paging.latest('chat', 'branch', 'agent')?.id).toBe('branch')
})

test('reconnect merges legacy and numbered entries once, validates the cursor branch and respects the byte ceiling', () => {
  using db = history()
  db.run(`insert into entries(id, session, parent, at, type, data, size, seq) values
    ('root', 'chat', null, 1, 'message', '{}', null, null),
    ('new', 'chat', 'root', 2, 'message', '{}', 79998, 2),
    ('legacy', 'chat', 'new', 3, 'message', '{}', null, null),
    ('head', 'chat', 'legacy', 4, 'message', '{}', 80000, 10),
    ('other', 'foreign', null, 5, 'message', '{}', null, null)`)
  const { since } = createPaging(db)
  expect(since('chat', 'head', 1)?.map(entry => [entry.id, entry.seq])).toEqual([['new', 2], ['legacy', 3], ['head', 10]])
  expect(since('chat', 'head', 'new')).toEqual(since('chat', 'head', 2))
  expect(since('chat', 'head', 3)?.map(entry => entry.id)).toEqual(['head'])
  expect(since('chat', 'head', 10)).toEqual([])
  expect(since('chat', 'head', 'other')).toBeUndefined()
  db.run("update entries set size = size + 1 where id = 'head'")
  expect(since('chat', 'head', 'root')).toBeUndefined()
  db.run("update entries set parent = 'new' where id = 'head'")
  expect(since('chat', 'head', 'legacy')).toBeUndefined()
})
