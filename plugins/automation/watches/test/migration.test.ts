import { createLedger } from '@sand/ledger/contract'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { openStore } from '../src/store'

test.each([1, 2])('watches v%i retains beta.10 deliveries and records wake times', version => {
  using db = new Database(':memory:', { strict: true })
  const ledger = createLedger(db)
  db.run('create table watches (id text primary key, body text not null, state text, queue text not null, sending text)')
  db.run("insert into schema values ('watches', ?)", [version])
  db.run(`insert into watches values ('a', '{"id":"a"}', null, '{"changes":[],"dropped":2}', null)`)
  const store = openStore(ledger)
  const watch = store.load()[0]!
  expect(watch).toMatchObject({ queue: { dropped: 2 }, wakes: [] })
  store.save({ ...watch, wakes: [42] })
  expect(openStore(ledger).load()).toEqual([{ ...watch, wakes: [42] }])
})
