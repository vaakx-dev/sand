import { createLedger } from '@sand/ledger/contract'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { openStore } from '../src/store'

test.each([1, 2])('memory v%i keeps scoped entries searchable and separates projects from bots', async version => {
  using db = new Database(':memory:', { strict: true })
  const ledger = createLedger(db)
  db.exec(await Bun.file(import.meta.dir + '/v1.sql').text())
  db.run("insert into schema values ('memory', ?)", [version])
  for (const space of ['bot', 'project']) {
    db.run(`insert into memory_entries values ('a', ?, 'one', 'rule', 'harbor', ?, 'user', 1, 1, 1, null, null, null, 'active', null, null, '[]')`, [space, space])
    db.run("insert into memory_refs values (?, 'one', 5)", [space])
  }
  const store = openStore(ledger)
  expect(store.search('one', 'harbor').map(entry => entry.text)).toEqual(['bot'])
  expect(db.query('select count(*) as total from memory_entries').get()).toEqual({ total: 2 })
  const entry = store.entries('one')[0]!
  expect(store.apply('one', [{ ...entry, topic: 'compass' }], 'edit')).toBe('6')
  expect(store.search('one', 'compass')).toHaveLength(1)
})
