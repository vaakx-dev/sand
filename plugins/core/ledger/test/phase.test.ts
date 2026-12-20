import { expect, spyOn, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { afterCommit, createLedger } from '../src/contract'

test('a failing listener cannot prevent later committed notifications', () => {
  using db = new Database(':memory:')
  const ledger = createLedger(db)
  const events: string[] = []
  expect(() => ledger.tx(() => {
    db.run('create table notes(body text)')
    ledger.tx(() => afterCommit(db, () => { throw new Error('first failure') }))
    afterCommit(db, () => {
      db.run("insert into notes values ('saved')")
      events.push('notified')
    })
    afterCommit(db, () => { throw new Error('second failure') })
  })).toThrow('first failure')
  expect(events).toEqual(['notified'])
  expect(db.query('select body from notes').get()).toEqual({ body: 'saved' })
})

test('slow writes report only phase and timing, never the stored data', () => {
  const db = new Database(':memory:')
  const ledger = createLedger(db)
  using warnings = spyOn(console, 'warn').mockImplementation(() => {})
  try {
    ledger.tx(() => {
      db.run("create table notes as select 'private payload' as body")
      Bun.sleepSync(210)
    })
    const events = warnings.mock.calls.map(([line]) => JSON.parse(line))
    expect(events).toContainEqual({ event: 'runtime.slow', phase: 'sqlite.immediate', durationMs: expect.any(Number) })
    expect(JSON.stringify(events)).not.toContain('private payload')
  } finally {
    db.close()
  }
})
