import { notificationField, notificationText, type Session } from '@sand/chats/contract'
import { createLedger } from '@sand/ledger/contract'
import { type OpenedSession, sessionOpened } from '@sand/server/contract'
import { Database } from 'bun:sqlite'
import { afterEach, expect, setSystemTime, test } from 'bun:test'
import type { EngineContext } from '../src/context'
import type { PendingItem, Priority, Turns } from '../src/contract'
import { serveTurns } from '../src/serve'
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

const queued = (store: ReturnType<typeof openStore>, conversation: string) => (minutes: number, priority: Priority, label: string) => {
  setSystemTime(START + minutes * MINUTE_MS)
  store.add(conversation, { kind: 'queue', prompt: label, label, origin: priority === 'user' ? 'user' : 'routine', priority, fresh: false })
}

test('a waiting item rises a rank every ten minutes, so a routine that waited long enough goes before a newer message', () => {
  const store = openStore()
  const soon = 'bot-soon'
  const late = 'bot-late'
  queued(store, soon)(0, 'routine', 'Evening wrap-up')
  queued(store, late)(0, 'routine', 'Evening wrap-up')
  queued(store, soon)(30, 'user', 'Quick question')
  queued(store, late)(45, 'user', 'Quick question')

  expect(store.next(soon)[0]?.label).toBe('Quick question')
  expect(store.next(late)[0]?.label).toBe('Evening wrap-up')
})

test('a hold or withdrawal during dispatch never consumes part of a batch, and files run alone', () => {
  const store = openStore()
  const job = { kind: 'queue', origin: 'job', priority: 'user', label: 'Run', fresh: false } as const
  const first = store.add('chat', { ...job, prompt: 'first' })
  const second = store.add('chat', { ...job, prompt: 'second' })
  const file = store.add('chat', { ...job, prompt: [{ type: 'file', path: '/tmp/log', name: 'log', size: 1 }] })
  const last = store.add('chat', { ...job, prompt: 'last' })
  const batch = store.next('chat')
  expect(batch).toEqual([first, second])
  store.hold('chat', second.id, true)
  expect(store.take('chat', batch)).toBe(false)
  expect(store.next('chat')).toEqual([first])
  store.remove('chat', second.id)
  expect(store.take('chat', batch)).toBe(false)
  expect(store.take('chat', [first])).toBe(true)
  expect(store.next('chat')).toEqual([file])
  expect(store.list('chat')).toEqual([file, last])
})

test('malformed or non-prompt JSON in pending falls back to label without throwing', () => {
  const ledger = createLedger(new Database(':memory:', { strict: true }))
  ledger.migrate('turns', schema)
  const store = createPendingStore(ledger.db)
  ledger.db
    .query(
      `insert into pending (id, owner, conversation, kind, prompt, label, origin, rank, fresh, at)
       values ($id, 'thread', 'c1', 'queue', $prompt, $label, 'user', 0, 0, $at)`,
    )
    .run({ id: 'p-bad-json', prompt: '{broken', label: 'Fallback label', at: 1 })
  ledger.db
    .query(
      `insert into pending (id, owner, conversation, kind, prompt, label, origin, rank, fresh, at)
       values ($id, 'thread', 'c1', 'queue', $prompt, $label, 'user', 0, 0, $at)`,
    )
    .run({ id: 'p-bad-shape', prompt: '{"unexpected":true}', label: 'Shape fallback', at: 2 })

  const items = store.list('c1')
  expect(items.map(item => ({ id: item.id, prompt: item.prompt }))).toEqual([
    { id: 'p-bad-json', prompt: 'Fallback label' },
    { id: 'p-bad-shape', prompt: 'Shape fallback' },
  ])
  expect(store.next('c1')[0]?.prompt).toBe('Fallback label')
})

test('sessionOpened caps oversized string and coalesced block pending prompts for the wire', () => {
  const huge = 'x'.repeat(20_000)
  const notice = notificationText({ from: 'job', id: 'build', kind: 'command', label: 'Build', status: 'done', at: START, result: huge })
  const items: PendingItem[] = [
    { id: 'p1', kind: 'queue', label: 'L'.repeat(500), prompt: huge, origin: 'user', priority: 'user', fresh: false, held: false, at: 1 },
    {
      id: 'p2',
      kind: 'queue',
      label: 'Coalesced watch',
      prompt: [
        { type: 'file' as const, name: 'log.txt', path: '/tmp/log.txt', size: 10 },
        ...Array.from({ length: 50 }, (_, index) => ({ type: 'text' as const, text: `chunk-${index}-${'y'.repeat(500)}` })),
      ],
      origin: 'wake',
      priority: 'watch',
      fresh: false,
      held: false,
      at: 2,
    },
  ]

  items.push({ ...items[0]!, id: 'job', origin: 'job', prompt: notice })
  items.push({ ...items[0]!, id: 'custom', prompt: [{ type: 'text', text: `<report>${huge}</report>` }] })

  let onOpened: ((opened: OpenedSession, chat: Session) => OpenedSession) | undefined
  const ctx = {
    on(event: unknown, handler: unknown) {
      if (event === sessionOpened) onOpened = handler as typeof onOpened
      return () => {}
    },
    watch() {
      return () => {}
    },
  } as unknown as EngineContext
  const service = { pending: () => items } as unknown as Turns
  serveTurns(ctx, service, () => [])

  const result = onOpened!({ entries: [] } as unknown as OpenedSession, { id: 'c1' } as Session)
  const [first, second, job, custom] = result.pending ?? []
  const preview = String(job?.prompt)
  expect(preview.length).toBeLessThanOrEqual(4_000)
  expect(notificationField(preview, 'task-notification')).toContain('<job>build</job>')
  expect(notificationField(preview, 'result')).toStartWith('xxx')
  const block = Array.isArray(custom?.prompt) && custom.prompt[0]
  expect(block && block.type === 'text' && notificationField(block.text, 'report')).toStartWith('xxx')
  expect(items[2]?.prompt).toBe(notice)
  expect(first?.label.length).toBeLessThanOrEqual(241)
  expect(typeof first?.prompt === 'string' && first.prompt.length).toBeLessThanOrEqual(4_001)
  expect(Array.isArray(second?.prompt)).toBe(true)
  const secondTextLength = (second!.prompt as Array<{ type: string; text?: string }>).reduce(
    (sum, block) => sum + (block.type === 'text' ? (block.text?.length ?? 0) : 0),
    0,
  )
  expect(secondTextLength).toBeLessThanOrEqual(4_010)
  expect(items[0]!.prompt).toBe(huge)
})
