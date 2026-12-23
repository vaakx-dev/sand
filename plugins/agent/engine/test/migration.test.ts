import { createLedger } from '@sand/ledger/contract'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { openStores } from '../src/store'

function layout(db: Database) {
  return db.query(`select m.name as table_name, p.name, p.type, p.[notnull], p.dflt_value, p.pk
    from sqlite_schema m join pragma_table_info(m.name) p where m.type = 'table'
    union all select m.name, i.name, i.seqno, null, null, null from sqlite_schema m join pragma_index_info(m.name) i
    where m.type = 'index' order by 1, 2`).all()
}

test.each([8, 9])('turns v%i retains beta.10 prompts and accepts priority work', async version => {
  using db = new Database(':memory:', { strict: true })
  const ledger = createLedger(db)
  db.exec(await Bun.file(import.meta.dir + '/beta10.sql').text())
  db.run("insert into schema values ('turns', ?)", [version])
  db.run(`insert into pending (id, conversation, kind, prompt, label, origin, at) values ('old', 'chat', 'queue', '"Keep"', 'Keep', 'user', 1)`)
  const { pending } = openStores(ledger)
  const waiting = pending.next('chat')
  expect(waiting[0]).toMatchObject({ id: 'old', prompt: 'Keep', priority: 'user', fresh: false })
  const added = pending.add('chat', { kind: 'queue', prompt: 'Notice', label: 'Notice', origin: 'routine', priority: 'watch', fresh: true })
  expect(pending.take('chat', waiting)).toBe(true)
  expect(openStores(ledger).pending.next('chat')).toEqual([added])
  using fresh = new Database(':memory:', { strict: true })
  openStores(createLedger(fresh))
  expect(layout(db)).toEqual(layout(fresh))
})

test.each(['rank only', 'both columns'])('turns v9 retains existing priority data with %s', async shape => {
  using db = new Database(':memory:', { strict: true })
  const ledger = createLedger(db)
  db.exec(await Bun.file(import.meta.dir + '/beta10.sql').text())
  db.exec(`insert into schema values ('turns', 9);
    alter table pending add column rank integer not null default 0;
    drop index pending_conversation;
    insert into pending (id, conversation, kind, prompt, label, origin, at, rank) values ('old', 'chat', 'queue', '"Keep"', 'Keep', 'routine', 1, 4)`)
  if (shape === 'both columns') db.exec('alter table pending add column fresh integer not null default 0; update pending set fresh = 1')
  expect(openStores(ledger).pending.next('chat')[0]).toMatchObject({ priority: 'routine', fresh: shape === 'both columns' })
  expect(db.query('select id from pending indexed by pending_conversation').get()).toEqual({ id: 'old' })
})
