import type { Entry, Message } from '@sand/chats/contract'
import { describe, expect, test } from 'bun:test'
import { slimCount, slimIdsFor } from '../src/slim'

let nextSeq = 1

const messageEntry = (id: string, parent: string | null, data: Message, slim?: boolean): Entry => ({
  id,
  session: 's1',
  parent,
  seq: nextSeq++,
  type: 'message',
  at: 1,
  data,
  ...(slim && { slim: true }),
})

const path: Entry[] = [
  messageEntry('u1', null, { role: 'user', content: [{ type: 'text', text: 'First prompt' }] }),
  messageEntry(
    'a1',
    'u1',
    {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'short...' },
        { type: 'tool_call', id: 'call-1', name: 'read', input: { path: 'a.ts' } },
      ],
    },
    true,
  ),
  messageEntry(
    'r1',
    'a1',
    {
      role: 'user',
      content: [{ type: 'tool_result', callId: 'call-1', content: [{ type: 'text', text: 'trimmed...' }] }],
    },
    true,
  ),
  messageEntry('a2', 'r1', { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] }),
  messageEntry('u2', 'a2', { role: 'user', content: [{ type: 'text', text: 'Second prompt' }] }),
  messageEntry(
    'a3',
    'u2',
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'second...' }] },
    true,
  ),
]

describe('slimIdsFor', () => {
  test('collects slim entries only within the expanded turn', () => {
    expect(slimIdsFor(path, 'turn:u1')).toEqual(['a1', 'r1'])
    expect(slimIdsFor(path, 'turn:u2')).toEqual(['a3'])
  })

  test('finds both tool_call and tool_result slim entries for a tool step', () => {
    expect(slimIdsFor(path, 'call-1')).toEqual(['a1', 'r1'])
  })

  test('finds the slim entry for a thinking step key', () => {
    expect(slimIdsFor(path, 'a3:0')).toEqual(['a3'])
  })

  test('returns empty when no entries are slim and counts slim entries in a map', () => {
    const full = path.map(({ slim: _, ...rest }) => rest)
    expect(slimIdsFor(full, 'turn:u1')).toEqual([])
    expect(slimCount(new Map(path.map(entry => [entry.id, entry])))).toBe(3)
  })
})
