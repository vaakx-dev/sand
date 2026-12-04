import { expect, test } from 'bun:test'
import type { LLMEvent } from '@sand/accounts/contract'
import { createCoalescer } from '../src/stream/coalesce'

const session = { id: 'chat' }
const text = (value: string): LLMEvent => ({ type: 'text', index: 0, text: value })

const watch = (overdueMs = 1000) => {
  const sent: string[] = []
  const coalescer = createCoalescer<typeof session>(event => sent.push(event.type === 'text' ? event.text : `<${event.type}>`), overdueMs)
  return { sent, coalescer }
}

test('the first words of a reply go out at once, later words wait for the end of their paragraph, and nothing is lost', () => {
  const { sent, coalescer } = watch()
  coalescer.push(text('Hello'), session)
  expect(sent).toEqual(['Hello'])

  coalescer.push(text(' there,'), session)
  coalescer.push(text(' friend.'), session)
  expect(sent).toEqual(['Hello'])

  coalescer.push(text('\n\nNext'), session)
  expect(sent).toEqual(['Hello', ' there, friend.\n\n'])

  coalescer.push({ type: 'block', index: 0, block: { type: 'text', text: '' } }, session)
  expect(sent).toEqual(['Hello', ' there, friend.\n\n', 'Next', '<block>'])
  coalescer.stop()
})

test('words held past the overdue time go out by whole lines', async () => {
  const { sent, coalescer } = watch(20)
  coalescer.push(text('Start'), session)
  coalescer.push(text(' of a line\nand half'), session)
  for (let start = Date.now(); sent.length < 3 && Date.now() - start < 250; ) await Bun.sleep(10)
  expect(sent.join('')).toBe('Start of a line\nand half')
  expect(sent[1]).toBe(' of a line\n')
  coalescer.stop()
})

test('flushing one session leaves other sessions buffered', () => {
  const sent: Array<{ id: string; text: string }> = []
  const coalescer = createCoalescer<{ id: string }>(
    (event, current) => {
      if (event.type === 'text') sent.push({ id: current.id, text: event.text })
    },
    1000,
  )
  const first = { id: 'first' }
  const second = { id: 'second' }
  coalescer.push(text('A1'), first)
  coalescer.push(text('B1'), second)
  coalescer.push(text(' A2'), first)
  coalescer.push(text(' B2'), second)

  coalescer.flush('first')
  expect(sent).toEqual([
    { id: 'first', text: 'A1' },
    { id: 'second', text: 'B1' },
    { id: 'first', text: ' A2' },
  ])

  coalescer.flush('second')
  expect(sent).toEqual([
    { id: 'first', text: 'A1' },
    { id: 'second', text: 'B1' },
    { id: 'first', text: ' A2' },
    { id: 'second', text: ' B2' },
  ])
  coalescer.stop()
})
