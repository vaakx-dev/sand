import { afterEach, expect, jest, test } from 'bun:test'
import type { LLMEvent } from '@sand/accounts/contract'
import { createCoalescer } from '../src/stream/coalesce'

afterEach(() => jest.useRealTimers())

const session = { id: 'chat' }
const text = (value: string): LLMEvent => ({ type: 'text', index: 0, text: value })

const watch = (frameMs = 1000) => {
  const sent: string[] = []
  const coalescer = createCoalescer<typeof session>(event => sent.push(event.type === 'text' ? event.text : `<${event.type}>`), frameMs)
  return { sent, coalescer }
}

test('the first words go out immediately and a paragraph burst drains intact before the next block', () => {
  const { sent, coalescer } = watch()
  coalescer.push(text('Hello'), session)
  expect(sent).toEqual(['Hello'])

  const burst = Array.from({ length: 1000 }, (_, i) => ' résumé ' + i + '\n\n')
  for (const chunk of burst) coalescer.push(text(chunk), session)
  coalescer.push(text('Next'), session)
  expect(sent).toEqual(['Hello'])

  coalescer.push({ type: 'block', index: 0, block: { type: 'text', text: '' } }, session)
  expect(sent).toEqual(['Hello', burst.join('') + 'Next', '<block>'])
  coalescer.stop()
})

test('a burst drains on the frame timer and a later token goes out immediately', () => {
  jest.useFakeTimers()
  const { sent, coalescer } = watch(20)
  coalescer.push(text('Start'), session)
  coalescer.push(text(' of a line\nand half'), session)
  jest.advanceTimersByTime(20)
  expect(sent).toEqual(['Start', ' of a line\nand half'])
  jest.advanceTimersByTime(20)
  coalescer.push(text(' more'), session)
  expect(sent.at(-1)).toBe(' more')
  coalescer.stop()
})

test('stop immediately drains the last fragment exactly once', () => {
  const { sent, coalescer } = watch()
  coalescer.push(text('First'), session)
  coalescer.push(text(' last'), session)
  coalescer.stop()
  coalescer.flush()
  expect(sent).toEqual(['First', ' last'])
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
