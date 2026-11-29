import { type Block, type HistoryEntry, historyText, itemText, type Message, readHistory, readItem } from '@sand/chats/contract'
import { timestamp } from '@sand/util'
import { expect, test } from 'bun:test'

const AT = Date.UTC(2030, 0, 2, 3, 4)
const COMMAND = 'grep -r "C:\\temp\\logs" --include="*.txt" .'
const LOG = `${'x'.repeat(8_500)}needle`

const said = (seq: number, role: Message['role'], ...content: Block[]): HistoryEntry => ({ id: `entry-${seq}`, seq, at: AT, type: 'message', data: { role, content }, turn: 'turn-1' })

const entries: HistoryEntry[] = [
  said(1, 'user', { type: 'text', text: 'Find the log' }),
  said(2, 'assistant', { type: 'tool_call', id: 'call-1', name: 'shell', input: { command: COMMAND } }),
  said(3, 'user', { type: 'tool_result', callId: 'call-1', content: [{ type: 'text', text: LOG }] }),
  said(4, 'assistant', { type: 'tool_call', id: 'call-2', name: 'edit', input: { path: 'notes.md', limit: 3 } }),
  said(5, 'assistant', { type: 'text', text: 'Found it.' }),
]

const header = (seq: number, role: Message['role']) => `#${seq} ${role} ${timestamp(AT)}`

test('an activity page reads as plain text: tool calls show their raw input, with no escaping', () => {
  const reading = { view: 'activity' as const, after: 0, limit: 2 }
  expect(historyText(readHistory(entries, reading), reading)).toBe(
    [`${header(1, 'user')}\nFind the log`, `${header(2, 'assistant')}\n[shell] ${COMMAND}`, 'More newer items: after=2'].join('\n\n'),
  )
  const newest = { view: 'activity' as const, limit: 2 }
  expect(historyText(readHistory(entries, newest), newest)).toBe(
    [`${header(4, 'assistant')}\n[edit]\npath: notes.md\nlimit: 3`, `${header(5, 'assistant')}\nFound it.`, 'More older items: before=4'].join('\n\n'),
  )
})

test('a search finds text past where a page cuts the item short', () => {
  const reading = { view: 'activity' as const, query: 'NEEDLE' }
  const page = readHistory(entries, reading)
  expect(page.items.map(item => item.seq)).toEqual([3])
  expect(page.items[0]?.text).toBe(`[shell result] ${'x'.repeat(2_000)}… 6506 more characters`)
  expect(historyText(readHistory(entries, { query: 'nowhere' }), {})).toBe('No items')
})

test('one item reads in full in parts, each with a header that says where to read on', () => {
  const full = `[shell] ${COMMAND}\n[shell result] ${LOG}`
  const first = readItem(entries, 'entry-2#call-1')
  expect(first.nextOffset).toBe(8_000)
  expect(itemText(first)).toBe(`${header(2, 'assistant')} (cut; read on with offset=8000)\n${full.slice(0, 8_000)}`)
  expect(itemText(readItem(entries, 'entry-2#call-1', 8_000))).toBe(`${header(2, 'assistant')}\n${full.slice(8_000)}`)
  expect(() => readItem(entries, '9')).toThrow('No item 9')
})
