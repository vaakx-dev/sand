import { expect, test } from 'bun:test'
import type { Session, ToolCallBlock } from '@sand/chats/contract'
import { createProgressCoalescer } from '../src/stream/progress'

const sessionOf = (id: string) => ({ id }) as Session
const callOf = (id: string): ToolCallBlock => ({ type: 'tool_call', id, name: 'shell', input: {} })

test('rapid toolProgress chunks coalesce per session and callId', async () => {
  const sent: Array<{ session: string; call: string; text: string }> = []
  const progress = createProgressCoalescer(
    (call, text, session) => sent.push({ session: session.id, call: call.id, text }),
    20,
  )

  const a = sessionOf('a')
  const b = sessionOf('b')
  progress.push(callOf('c1'), 'line 1\n', a)
  progress.push(callOf('c1'), 'line 2\n', a)
  progress.push(callOf('c2'), 'other\n', a)
  progress.push(callOf('c1'), 'from b\n', b)

  expect(sent).toEqual([])
  for (let start = Date.now(); sent.length < 3 && Date.now() - start < 200; ) await Bun.sleep(10)

  expect(sent).toEqual([
    { session: 'a', call: 'c1', text: 'line 1\nline 2\n' },
    { session: 'a', call: 'c2', text: 'other\n' },
    { session: 'b', call: 'c1', text: 'from b\n' },
  ])
  progress.stop()
})

test('flushing one call or session leaves other buffered progress untouched', () => {
  const sent: Array<{ session: string; call: string; text: string }> = []
  const progress = createProgressCoalescer(
    (call, text, session) => sent.push({ session: session.id, call: call.id, text }),
    1000,
  )

  const a = sessionOf('a')
  const b = sessionOf('b')
  progress.push(callOf('c1'), 'first', a)
  progress.push(callOf('c2'), 'second', a)
  progress.push(callOf('c1'), 'remote', b)

  progress.flush('a', 'c1')
  expect(sent).toEqual([{ session: 'a', call: 'c1', text: 'first' }])

  progress.flush('a')
  expect(sent).toEqual([
    { session: 'a', call: 'c1', text: 'first' },
    { session: 'a', call: 'c2', text: 'second' },
  ])

  progress.stop()
})
