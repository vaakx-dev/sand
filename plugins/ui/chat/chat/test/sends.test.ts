import { expect, test } from 'bun:test'
import type { Entry } from '@sand/chats/contract'
import type { Sending } from '@sand/composer/contract'
import type { PendingItem } from '@sand/engine/contract'
import type { OutboxItem } from '@sand/web-client/contract'
import { remainingSends, savedSends } from '../src/sends'

const prompt = 'Check again'
const session = 'thread'
const saved = (id: string, clientRequestId?: string): Entry => ({ id, session, clientRequestId, type: 'message', data: prompt, seq: 1, at: 1, parent: null })
const queued = (id: string): OutboxItem => ({ id, session, pc: 'office', prompt, label: prompt, at: 1 })
const local = (id: string): Sending => ({ id, conversation: session, prompt, at: 1, failed: false, actions: [], caption: () => 'Sending' })

test('the same send moves from local to pending to saved without hiding other sends of the same text', () => {
  const sending = local('one')
  const retry = { ...queued('two'), error: 'Unavailable' }
  const outbox = [queued('one'), retry]
  const thread: { id: string; pending: PendingItem[] } = { id: session, pending: [] }
  const rows = (...entries: Entry[]) => remainingSends(thread, savedSends(entries).requests, [sending], outbox)
  expect(rows()).toEqual({ pending: [], local: [sending], queued: [retry] })
  const item: PendingItem = { id: 'server', clientRequestId: 'one', kind: 'queue', prompt, label: prompt, at: 1, origin: 'user', priority: 'user', held: true, fresh: false }
  thread.pending = [item]
  expect(rows()).toEqual({ pending: [item], local: [], queued: [retry] })
  expect(rows(saved('entry', 'one'))).toEqual({ pending: [], local: [], queued: [retry] })
  thread.pending = []
  expect(rows(saved('entry', 'one'), saved('next', 'two'))).toEqual({ pending: [], local: [], queued: [] })
})

test('older entries without send IDs stay visible, and another thread cannot claim a retry', () => {
  const legacy = [saved('first'), saved('second')]
  const entry = saved('third', 'one')
  const { entries, requests } = savedSends([...legacy, entry, saved('copy', 'one')])
  expect(entries).toEqual([...legacy, entry])
  const retry = { ...queued('two'), error: 'Unavailable' }
  const other = { ...local('two'), conversation: 'other' }
  const rows = remainingSends({ id: session, pending: [] }, requests, [other], [retry])
  expect(rows).toEqual({ pending: [], local: [], queued: [retry] })
})
