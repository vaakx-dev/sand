import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import type { Entry, Message } from '@sand/chats/contract'
import type { Conversation, EntryView, EntryViews, TurnInfo } from '@sand/engine/contract'
import type { ProviderThreadInfo } from '../src/contract'
import { budgetOf, currentOf, fits } from '../src/handoff/budget'
import { prepareHandoff } from '../src/handoff/deliver'
import { coverageText, type Rendered } from '../src/handoff/render'
import { select } from '../src/handoff/select'
import { createHandoffStore } from '../src/store/handoffs'
import { schema } from '../src/store/schema'
import { pathOf } from '../src/view/path'

const room = { cap: 16_000, window: 200_000, native: 10_000, current: 1_000 }

test('a handoff gets what fits after the native context, the prompt and a quarter of the window, up to its cap', () => {
  expect(budgetOf(room)).toBe(16_000)
  expect(budgetOf({ ...room, window: 128_000, native: 90_000 })).toBe(128_000 - 90_000 - 1_000 - 32_000)
  expect(budgetOf({ ...room, window: 32_000, native: 10_000 })).toBe(32_000 - 10_000 - 1_000 - 16_000)
  expect(budgetOf({ ...room, native: 190_000 })).toBe(0)
  expect(budgetOf({ ...room, cap: Infinity })).toBe(200_000 - 10_000 - 1_000 - 50_000)
  expect(fits({ ...room, window: 128_000, native: 90_000 })).toBe(true)
  expect(fits({ ...room, native: 190_000 })).toBe(false)
  expect(budgetOf({ cap: 16_000, native: 190_000, current: 1_000 })).toBe(16_000)
  expect(fits({ cap: 16_000, native: 190_000, current: 1_000 })).toBe(true)
})

test('a prompt costs its text plus a fixed allowance per image and attachment', () => {
  const file = { type: 'file', name: 'a.txt', path: '/a.txt', size: 1 } as const
  const image = { type: 'image', mediaType: 'image/png', hash: 'h', size: 1 } as const
  expect(currentOf([{ type: 'text', text: 'hi' }, image, file])).toBe(4 + 8_192 + 4_096)
})

const item = (id: string, role: Rendered['role'], size: number, kind: Rendered['kind'] = role === 'user' ? 'prompt' : 'reply'): Rendered => ({
  id,
  role,
  kind,
  text: `[Historical ${role}; item=${id}]\n${'x'.repeat(size)}`,
})

const coverage = coverageText({ models: ['a/m'], first: 1, last: 9 })

test('a handoff keeps whole items, newest and the first prompt first, skips what does not fit, and reads in order', () => {
  const items = [item('first', 'user', 10), item('old', 'assistant', 100), item('huge', 'assistant', 5_000), item('ask', 'user', 100), item('reply', 'assistant', 10), item('last', 'user', 10)]

  const roomy = select(items, coverage, 2_000)
  expect(roomy.items.map(found => found.id)).toEqual(['first', 'old', 'ask', 'reply', 'last'])
  expect(roomy.items).toContainEqual(items[1]!)
  expect(roomy.omitted).toEqual(['huge'])
  expect(roomy.context).toContain(': 5 shown, 1 left out.')

  const none = select(items, coverage, 0)
  expect(none.items).toEqual([])
  expect(none.context).toContain(': 0 shown, 6 left out.')
})

test('a prompt larger than the available context keeps both ends and a way to retrieve the rest without displacing whole replies', () => {
  const ask = item('ask', 'user', 0)
  ask.text += `Use violet. ${'𝄞'.repeat(20_000)} Keep blue.`
  const reply = item('reply', 'assistant', 400)
  const selected = select([ask, reply], coverage, 3_000)
  const [excerpt, answer] = selected.items
  expect(answer).toEqual(reply)
  expect(excerpt!.text).toStartWith('[Historical user; item=ask]\nUse violet.')
  expect(excerpt!.text).toEndWith('Keep blue.')
  expect(excerpt!.text).toContain('history_read item=ask')
  expect(Buffer.from(excerpt!.text).toString()).toBe(excerpt!.text)
  expect(Buffer.byteLength(JSON.stringify([selected.context, excerpt, answer]))).toBeLessThan(3_000)
})

test('a handoff always carries the compaction summary, even when nothing else fits', () => {
  const items = [item('summary', 'user', 5_000, 'summary'), item('ask', 'user', 100), item('reply', 'assistant', 10)]

  const tight = select(items, coverage, 0)
  expect(tight.items.map(found => found.id)).toEqual(['summary'])
  expect(tight.omitted).toEqual(['ask', 'reply'])
})

test('a large compaction summary is clipped so recent user and assistant turns still fit within budget', () => {
  const items = [item('summary', 'user', 14_000, 'summary'), item('old', 'user', 100), item('ask', 'user', 120), item('reply', 'assistant', 120)]

  const selected = select(items, coverage, 16_000)
  expect(selected.items.map(found => found.id)).toEqual(['summary', 'old', 'ask', 'reply'])
  expect(selected.items[0]!.text).toContain('history_read item=summary')
  expect(Buffer.byteLength(selected.items[0]!.text)).toBeLessThan(8_000)
  expect(selected.omitted).toEqual([])
})

const handoffStore = () => {
  const db = new Database(':memory:', { strict: true })
  for (const sql of schema[0]!) db.run(sql)
  return createHandoffStore(db)
}

const msg = (id: string, seq: number, role: Message['role'], text: string): Entry => ({
  id,
  session: 'chat-1',
  parent: null,
  seq,
  at: seq,
  type: 'message',
  data: { role, content: [{ type: 'text', text }] } satisfies Message,
})

const compaction = (id: string, seq: number, summary: string, keep?: string): Entry => ({
  id,
  session: 'chat-1',
  parent: null,
  seq,
  at: seq,
  type: 'compaction',
  data: { summary, ...(keep && { keep }) },
})

const viewMap = new Map<string, EntryView>([
  ['message', { type: 'message', message: entry => entry.data as Message }],
  [
    'compaction',
    {
      type: 'compaction',
      message: entry => ({ role: 'user', content: [{ type: 'text', text: (entry.data as { summary: string }).summary }] }),
      resets: entry => ({ keep: (entry.data as { keep?: string }).keep ?? null }),
    },
  ],
])

const views: EntryViews = {
  resetTypes: () => [...viewMap.values()].filter(view => view.resets).map(view => view.type),
  get: type => viewMap.get(type),
  register: () => () => {},
}

const threadOf = (model: string): ProviderThreadInfo => ({
  id: 'pt-1',
  conversation: 'chat-1',
  source: model.split('/')[0]!,
  model,
  generation: 2,
  status: 'idle',
  system: '',
  seen: [],
  speed: 'normal',
  context: 0,
  used: 0,
  created: 0,
})

const turnOf = (prompt: string, model: string): TurnInfo => ({
  id: 'turn-1',
  session: 'chat-1',
  ordinal: 1,
  origin: 'user',
  status: 'running',
  step: 1,
  prompt,
  selection: { source: model.split('/')[0]!, model, speed: 'normal' },
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  started: 0,
})

const fakeConversation = () => {
  const appended: Array<{ type: string; data: unknown }> = []
  const conversation = {
    id: 'chat-1',
    cwd: '/tmp',
    append(type: string, data: unknown) {
      appended.push({ type, data })
      return { id: `app-${appended.length}` }
    },
  } as unknown as Conversation
  return { conversation, appended }
}

test('transcript handoffs bound complete items while preserving tool JSON and the output tail', () => {
  const text = 'begin' + '𝄞'.repeat(300_000) + 'end'
  const inputs = [{ path: 'a', content: text }, { nested: { edits: [{ content: text }] } }, Array(300_000).fill('row'), { action: 'list' }]
  const calls = inputs.map((input, i) => ({ type: 'tool_call', name: 'edit', id: String(i), input } as const))
  const results = calls.map(({ id }) => ({ type: 'tool_result', callId: id, content: [{ type: 'text', text }] }))
  const entries = [
    msg('prompt', 1, 'user', text),
    { ...msg('calls', 2, 'assistant', ''), data: { role: 'assistant', content: calls } },
    { ...msg('results', 3, 'user', ''), data: { role: 'user', content: results } },
    msg('current', 4, 'user', 'next'),
  ]
  const store = handoffStore()
  const { conversation } = fakeConversation()
  const thread = threadOf('n/m')
  prepareHandoff(store, { conversation, turn: turnOf('current', thread.model), path: pathOf(entries, views), thread, strategy: 'transcript', made: new Map(), budget: Infinity })!()
  const { items } = store.pending(thread.id)!
  expect(items).toHaveLength(5)
  for (const item of items) {
    expect(Buffer.byteLength(item.text)).toBeLessThan(1_048_576)
    expect(item.text).toContain('history_read')
    expect(item.text.endsWith('𝄞end')).toBe(true)
    expect(item.text).not.toContain('�')
  }
  const args = items.slice(1).map(item => item.text.split('Tool edit(')[1]!.split(') →')[0]!)
  for (const json of args.slice(0, 3)) expect(JSON.parse(json)).toMatchObject({ _truncated: true })
  expect(JSON.parse(args[0]!)).toMatchObject({ path: 'a' })
  expect(args[3]).toBe(JSON.stringify(inputs[3]))
})

test('full handoff deduplicates a compaction summary whose keep pointer precedes the compaction entry', () => {
  const entries = [
    msg('u0', 1, 'user', 'kept before compaction'),
    msg('a0', 2, 'assistant', 'reply before compaction'),
    compaction('c1', 3, `Summary:\n${'s'.repeat(7_500)}`, 'u0'),
    msg('u1', 4, 'user', 'recent ask'),
    msg('a1', 5, 'assistant', 'recent reply'),
    msg('u2', 6, 'user', 'current prompt'),
  ]
  const store = handoffStore()
  const { conversation } = fakeConversation()
  const thread = threadOf('agy/gemini-4-neon')
  const made = new Map(entries.map(entry => [entry.id, 'agy/gemini-4-neon']))

  prepareHandoff(store, { conversation, turn: turnOf('u2', thread.model), path: pathOf(entries, views), thread, strategy: 'full', made, budget: 16_000 })!()
  const pending = store.pending(thread.id)!
  const summaryCount = pending.items.filter(found => found.text.includes('item=c1;')).length
  expect(summaryCount).toBe(1)
  expect(pending.text).toContain('recent ask')
  expect(pending.text).toContain('recent reply')
})

test('same-model recovery omits stale different-model attribution and handoff banner, while a real model switch keeps both', () => {
  const entries = [
    msg('u0', 1, 'user', 'old claude prompt'),
    msg('a0', 2, 'assistant', 'x'.repeat(12_000)),
    msg('u1', 3, 'user', 'recent neon prompt'),
    msg('a1', 4, 'assistant', 'recent neon reply'),
    msg('u2', 5, 'user', 'current prompt'),
  ]
  const made = new Map<string, string>([
    ['u0', 'claude/opus'],
    ['a0', 'claude/opus'],
    ['u1', 'agy/gemini-4-neon'],
    ['a1', 'agy/gemini-4-neon'],
  ])

  const sameStore = handoffStore()
  const sameChat = fakeConversation()
  const neon = threadOf('agy/gemini-4-neon')
  prepareHandoff(sameStore, { conversation: sameChat.conversation, turn: turnOf('u2', neon.model), path: pathOf(entries, views), thread: neon, strategy: 'full', made, budget: 2_000 })!()
  const sameHandoff = sameStore.pending(neon.id)!
  expect(sameHandoff.context).not.toContain('with replies from another model')
  expect(sameHandoff.text).toContain('recent neon reply')
  expect(sameChat.appended).toEqual([])

  const switchStore = handoffStore()
  const switchChat = fakeConversation()
  const other = threadOf('openai/gpt-5')
  prepareHandoff(switchStore, { conversation: switchChat.conversation, turn: turnOf('u2', other.model), path: pathOf(entries, views), thread: other, strategy: 'full', made, budget: 2_000 })!()
  const switchHandoff = switchStore.pending(other.id)!
  expect(switchHandoff.context).toContain('with replies from another model (agy/gemini-4-neon)')
  expect(switchChat.appended).toHaveLength(1)
  expect(switchChat.appended[0]!.type).toBe('handoff')
})
