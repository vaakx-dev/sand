import { isSlim, slimEntry, slimTail, type Entry, type Message, type ToolCallBlock, type ToolResultBlock } from '@sand/chats/contract'
import { startSand } from '@sand/harness'
import { expect, test } from 'bun:test'

const longText = (prefix: string, size = 400) => `${prefix}${'x'.repeat(size)}`

const entry = (id: string, parent: string | null, data: Message, seq: number): Entry => ({
  id,
  session: 's1',
  parent,
  at: seq * 1000,
  type: 'message',
  data,
  seq,
})

test('slimTail trims bulky tool calls, tool results, and thinking on completed turns while keeping replies and the newest turn intact', () => {
  const ask1 = entry('u1', null, { role: 'user', content: [{ type: 'text', text: longText('ask1 ') }] }, 1)
  const step1 = entry(
    'a1',
    'u1',
    {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: longText('plan '), signature: 'sig-1' },
        { type: 'redacted_thinking', data: 'opaque-blob' },
        {
          type: 'tool_call',
          id: 'c1',
          name: 'edit',
          input: {
            path: 'src/app.ts',
            edits: [{ path: 'src/app.ts', old_string: longText('old '), new_string: longText('new ') }],
            extra: longText('ignored '),
          },
        },
        { type: 'text', text: longText('reply1 ') },
      ],
    },
    2,
  )
  const result1 = entry(
    'r1',
    'a1',
    {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          callId: 'c1',
          content: [{ type: 'text', text: longText('output ') }],
        },
      ],
    },
    3,
  )
  const ask2 = entry('u2', 'r1', { role: 'user', content: [{ type: 'text', text: 'latest ask' }] }, 4)
  const step2 = entry(
    'a2',
    'u2',
    {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: longText('latest-think '), signature: 'sig-2' },
        { type: 'tool_call', id: 'c2', name: 'shell', input: { command: longText('cmd ') } },
      ],
    },
    5,
  )
  const result2 = entry(
    'r2',
    'a2',
    {
      role: 'user',
      content: [{ type: 'tool_result', callId: 'c2', content: [{ type: 'text', text: longText('latest-out ') }] }],
    },
    6,
  )

  const slimmed = slimTail([ask1, step1, result1, ask2, step2, result2])

  expect(isSlim(slimmed[0]!)).toBe(false)
  expect(slimmed[0]).toEqual(ask1)

  expect(isSlim(slimmed[1]!)).toBe(true)
  const a1 = slimmed[1]!.data as Message
  expect(a1.content[0]).toEqual({ type: 'thinking', thinking: expect.any(String) })
  expect((a1.content[0] as { thinking: string }).thinking.length).toBeLessThanOrEqual(120)
  expect(a1.content[1]).toEqual({ type: 'redacted_thinking', data: '' })
  const call1 = a1.content[2] as ToolCallBlock
  expect(call1.input).toEqual({ path: 'src/app.ts', edits: [{ path: 'src/app.ts' }] })
  expect(a1.content[3]).toEqual({ type: 'text', text: longText('reply1 ') })

  expect(isSlim(slimmed[2]!)).toBe(true)
  const r1 = (slimmed[2]!.data as Message).content[0] as ToolResultBlock
  expect(r1.content[0]).toEqual({ type: 'text', text: expect.any(String) })
  expect((r1.content[0] as { text: string }).text.length).toBeLessThanOrEqual(120)

  expect(isSlim(slimmed[3]!)).toBe(false)
  expect(isSlim(slimmed[4]!)).toBe(false)
  expect(isSlim(slimmed[5]!)).toBe(false)
  expect(slimmed.slice(3)).toEqual([ask2, step2, result2])
})

test('slimEntry leaves short entries unmodified and without slim flag', () => {
  const short = entry(
    'a1',
    null,
    {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'brief' },
        { type: 'tool_call', id: 'c1', name: 'read', input: { path: 'a.ts' } },
      ],
    },
    1,
  )
  const result = slimEntry(short)
  expect(result).toBe(short)
  expect(isSlim(result)).toBe(false)
})

test('slimEntry tolerates malformed or legacy blocks without throwing', () => {
  const legacy = {
    id: 'a-legacy',
    session: 's1',
    parent: null,
    at: 1,
    type: 'message',
    seq: 1,
    data: {
      role: 'assistant',
      content: [
        { type: 'thinking' },
        { type: 'redacted_thinking' },
        { type: 'tool_call', id: 'c1', name: 'read', input: undefined, malformed: null },
        { type: 'tool_result', id: 'c1', content: 'plain-string-result' },
        { type: 'tool_result', id: 'c2', content: [{ type: 'text' }, null] },
        null,
      ],
    },
  } as unknown as Entry
  expect(() => slimEntry(legacy)).not.toThrow()
})

test('entriesById returns full entries in requested order scoped to the session', async () => {
  const sand = await startSand([])
  try {
    const first = sand.sessions.thread(sand.home)
    const second = sand.sessions.thread(sand.home)
    const e1 = first.append('message', { role: 'user', content: [{ type: 'text', text: 'one' }] })
    const e2 = first.append('message', { role: 'assistant', content: [{ type: 'text', text: 'two' }] })
    const foreign = second.append('message', { role: 'user', content: [{ type: 'text', text: 'other' }] })

    const loaded = first.entriesById([e2.id, foreign.id, 'missing', e1.id])
    expect(loaded.map(item => item.id)).toEqual([e2.id, e1.id])
    expect(loaded[0]!.data).toEqual(e2.data)
    expect(loaded[1]!.data).toEqual(e1.data)
  } finally {
    await sand.stop()
  }
})

test('collapsed scripts keep the call count and a bounded preview without code or nested outputs', () => {
  const calls = Array.from({ length: 24 }, (_, i) => ({
    call: { type: 'tool_call', id: String(i), name: 'read', input: { path: 'a.ts' } },
    result: { type: 'tool_result', callId: String(i), content: [{ type: 'text', text: longText('body') }] },
  }))
  const data = { id: 'run', code: longText('run'), calls }
  const slim = slimEntry({ id: 'record', session: 's', type: 'script', at: 1, seq: 1, parent: null, data })
  expect(slim).toMatchObject({ slim: true, data: { code: '', callCount: 24 } })
  expect((slim.data as { calls: unknown[] }).calls).toEqual(calls.slice(0, 16).map(({ call }) => ({ call })))
  expect(data.calls[23]?.result.content[0]?.text).toBe(longText('body'))
})

test('many small result items are capped without truncating the source entry', () => {
  const content = Array.from({ length: 12 }, (_, index) => ({ type: 'text' as const, text: String(index) }))
  const source = entry('result', null, { role: 'user', content: [{ type: 'tool_result', callId: 'call', content }] }, 1)
  const preview = slimEntry(source)
  expect(preview.slim).toBe(true)
  expect((preview.data as Message).content[0]).toEqual({ type: 'tool_result', callId: 'call', content: content.slice(0, 8) })
  expect(content).toHaveLength(12)
})
