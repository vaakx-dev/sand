import { expect, spyOn, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { createLedger } from '../src/contract'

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
