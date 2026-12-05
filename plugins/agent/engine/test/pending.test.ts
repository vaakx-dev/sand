import { createLedger } from '@sand/ledger/contract'
import { Database } from 'bun:sqlite'
import { afterEach, expect, setSystemTime, test } from 'bun:test'
import type { ConversationRef, Priority } from '../src/contract'
import { createPendingStore } from '../src/store/pending'
import { schema } from '../src/store/schema'

const MINUTE_MS = 60_000
const START = Date.parse('2026-11-04T09:00:00Z')

afterEach(() => setSystemTime())

const openStore = () => {
  const ledger = createLedger(new Database(':memory:', { strict: true }))
  ledger.migrate('turns', schema)
  return createPendingStore(ledger.db)
}

const queued = (store: ReturnType<typeof openStore>, conversation: ConversationRef) => (minutes: number, priority: Priority, label: string) => {
  setSystemTime(START + minutes * MINUTE_MS)
  store.add(conversation, { kind: 'queue', prompt: label, label, origin: priority === 'user' ? 'user' : 'routine', priority, fresh: false })
}

test('a waiting item rises a rank every ten minutes, so a routine that waited long enough goes before a newer message', () => {
  const store = openStore()
  const soon = { owner: 'bot', id: 'bot-soon' } as const
  const late = { owner: 'bot', id: 'bot-late' } as const
  queued(store, soon)(0, 'routine', 'Evening wrap-up')
  queued(store, late)(0, 'routine', 'Evening wrap-up')
  queued(store, soon)(30, 'user', 'Quick question')
  queued(store, late)(45, 'user', 'Quick question')

  expect(store.next(soon)?.label).toBe('Quick question')
  expect(store.next(late)?.label).toBe('Evening wrap-up')
})
