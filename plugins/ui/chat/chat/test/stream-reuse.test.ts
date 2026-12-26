import { expect, test } from 'bun:test'
import type { Item, Row } from '@sand/transcript/contract'
import type { Thread } from '@sand/web-client/contract'
import { StreamTracker } from '../src/live/stream'
import { foldTurns, TurnFolder, type FoldOptions } from '../src/turns/fold'
import { RowCache, type TurnContext } from '../src/turns/rows'

type LiveBlock = Thread['live'][number]

const buildTurns = (count: number, streamingText: string): Item[] => {
  const items: Item[] = []
  for (let index = 0; index < count; index++) {
    const base = (index + 1) * 1000
    items.push({ kind: 'user', key: `u${index}`, opens: `u${index}`, parts: [{ kind: 'text', text: `Question ${index}` }], steer: false, at: base })
    items.push({
      kind: 'tools',
      key: `t${index}`,
      start: base + 10,
      end: base + 50,
      running: false,
      steps: [{ kind: 'tool', key: `c${index}`, tool: { call: { type: 'tool_call', id: `c${index}`, name: 'read', input: { path: `src/file-${index}.ts` } }, status: 'done', thread: 't' } }],
    })
    const last = index === count - 1
    items.push({ kind: 'text', key: `r${index}`, text: last ? streamingText : `Answer ${index}`, streaming: last, at: base + 100 })
  }
  return items
}

test('TurnFolder matches foldTurns across streaming updates and turn toggles', () => {
  const openKeys = new Set<string>()
  const folder = new TurnFolder()
  const baseOptions = (): FoldOptions => ({
    older: false,
    running: true,
    waiting: false,
    streaming: true,
    started: 200_000,
    nested: [],
    open: key => openKeys.has(key),
  })

  const frame1 = buildTurns(40, 'hello')
  const frame2 = [...frame1.slice(0, -1), { ...frame1.at(-1)!, text: 'hello world' } as Item]

  const folded1 = folder.fold(frame1, baseOptions())
  expect(folded1).toEqual(foldTurns(frame1, baseOptions()))

  const folded2 = folder.fold(frame2, baseOptions())
  expect(folded2).toEqual(foldTurns(frame2, baseOptions()))
  expect(folded2[0]).toBe(folded1[0])
  expect(folded2[1]).toBe(folded1[1])

  openKeys.add('turn:u0')
  const toggled = folder.fold(frame2, baseOptions())
  expect(toggled).toEqual(foldTurns(frame2, baseOptions()))
  expect(toggled.some(entry => entry.key === 't0')).toBe(true)
})

test('RowCache reuses unchanged Row wrappers during streaming frames', () => {
  const folder = new TurnFolder()
  const cache = new RowCache()
  let innerBuilds = 0
  const context = {
    rows: {
      item: (item: Item): Row[] => {
        innerBuilds++
        return [{ key: item.key, data: item, view: () => null }]
      },
    },
  } as unknown as TurnContext

  const options: FoldOptions = {
    older: false,
    running: true,
    waiting: false,
    streaming: true,
    started: 200_000,
    nested: [],
    open: () => false,
  }

  const settled = buildTurns(50, 'tok0')
  const first = cache.resolve(folder.fold(settled, options), context)
  innerBuilds = 0

  const next = [...settled.slice(0, -1), { ...settled.at(-1)!, text: 'tok0 tok1' } as Item]
  const second = cache.resolve(folder.fold(next, options), context)

  expect(second.length).toBe(first.length)
  let reused = 0
  for (let index = 0; index < first.length - 1; index++) {
    if (second[index]!.row === first[index]!.row) reused++
  }
  expect(reused).toBe(first.length - 1)
  expect(second.at(-1)!.row).not.toBe(first.at(-1)!.row)
  expect(innerBuilds).toBe(1)
})

test('StreamTracker patches live text in-place and falls back to full fold on mid-turn tool calls or turn end', () => {
  const folder = new TurnFolder()
  const tracker = new StreamTracker()
  const options: FoldOptions = {
    older: false,
    running: true,
    waiting: false,
    streaming: true,
    started: 1000,
    nested: [],
    open: () => false,
  }
  const head = 'u0'
  const baseItems: Item[] = [
    { kind: 'user', key: 'u0', opens: 'u0', parts: [{ kind: 'text', text: 'hi' }], steer: false, at: 1000 },
    { kind: 'text', key: 'u0:0', text: 'Let me', streaming: true, at: 1200 },
  ]
  const live1: LiveBlock[] = [{ type: 'text', index: 0, text: 'Let me', done: false }]
  tracker.record(head, live1, folder.fold(baseItems, options))

  expect(tracker.plan(head, [{ type: 'text', index: 0, text: 'Let me', done: false }], () => false)).toEqual({ kind: 'noop' })

  const patch = tracker.plan(head, [{ type: 'text', index: 0, text: 'Let me check that.', done: false }], () => false)
  expect(patch).toEqual({
    kind: 'text',
    rowKey: 'text:u0:0',
    item: { kind: 'text', key: 'u0:0', text: 'Let me check that.', streaming: true, at: 1200 },
  })

  const withTool: LiveBlock[] = [
    { type: 'text', index: 0, text: 'Let me check that.', done: true },
    { type: 'tool', index: 1, id: 'c1', name: 'read', input: '{}' },
  ]
  expect(tracker.plan(head, withTool, () => false)).toEqual({ kind: 'full' })

  expect(tracker.plan(head, [{ type: 'text', index: 0, text: 'Let me check that.', done: true }], () => false)).toEqual({ kind: 'full' })
  expect(tracker.plan(head, [], () => false)).toEqual({ kind: 'full' })
})

test('StreamTracker patches collapsed thinking head in-place and falls back to full fold when expanded', () => {
  const folder = new TurnFolder()
  const tracker = new StreamTracker()
  const options: FoldOptions = {
    older: false,
    running: true,
    waiting: false,
    streaming: true,
    started: 1000,
    nested: [],
    open: () => false,
  }
  const head = 'u0'
  const baseItems: Item[] = [
    { kind: 'user', key: 'u0', opens: 'u0', parts: [{ kind: 'text', text: 'hi' }], steer: false, at: 1000 },
    { kind: 'thinking', key: 'u0:0', text: '**Checking**', streaming: true, at: 1200 },
  ]
  tracker.record(head, [{ type: 'thinking', index: 0, text: '**Checking**', done: false }], folder.fold(baseItems, options))

  expect(tracker.plan(head, [{ type: 'thinking', index: 0, text: '**Checking files**', done: false }], () => false)).toEqual({ kind: 'noop' })

  const patch = tracker.plan(head, [{ type: 'thinking', index: 0, text: '**Checking files**\nReading controller.tsx', done: false }], () => false)
  expect(patch.kind).toBe('turn')
  if (patch.kind === 'turn') {
    expect(patch.rowKey).toBe('turn:u0')
    expect(patch.head.thought).toEqual({ key: 'u0:0', body: 'Reading controller.tsx' })
  }

  expect(tracker.plan(head, [{ type: 'thinking', index: 0, text: '**Checking files**\nReading controller.tsx and more', done: false }], () => true)).toEqual({ kind: 'full' })
})

test('RowCache invalidateTurn returns a fresh Row wrapper when a turn returns to its pre-patch TurnHead', () => {
  const folder = new TurnFolder()
  const cache = new RowCache()
  const context = {
    rows: { item: (item: Item): Row[] => [{ key: item.key, data: item, view: () => null }] },
  } as unknown as TurnContext
  const options: FoldOptions = {
    older: false,
    running: true,
    waiting: false,
    streaming: true,
    started: 1000,
    nested: [],
    open: () => false,
  }
  const user: Item = { kind: 'user', key: 'u0', opens: 'u0', parts: [{ kind: 'text', text: 'hi' }], steer: false, at: 1000 }
  const emptyTitle: Item = { kind: 'thinking', key: 'u0:0', text: '**', streaming: true, at: 1200 }
  const closedTitle: Item = { kind: 'thinking', key: 'u0:0', text: '**Checking**', streaming: false, at: 1200 }

  const first = cache.resolve(folder.fold([user, emptyTitle], options), context)
  const firstTurn = first.find(entry => entry.entry === 'turn:u0')!
  cache.invalidateTurn('turn:u0')
  const after = cache.resolve(folder.fold([user, closedTitle], options), context)
  const afterTurn = after.find(entry => entry.entry === 'turn:u0')!
  expect(afterTurn.row).not.toBe(firstTurn.row)
})

test('StreamTracker uses the live thinking block key in multi-step groups and falls back to full fold when its body clears', () => {
  const folder = new TurnFolder()
  const tracker = new StreamTracker()
  const options: FoldOptions = {
    older: false,
    running: true,
    waiting: false,
    streaming: true,
    started: 1000,
    nested: [],
    open: () => false,
  }
  const items: Item[] = [
    { kind: 'user', key: 'u0', opens: 'u0', parts: [{ kind: 'text', text: 'hi' }], steer: false, at: 1000 },
    { kind: 'thinking', key: 'a1:0', text: '**Step 1**\nEarlier settled thought', streaming: false, at: 1100 },
    {
      kind: 'tools',
      key: 't1',
      start: 1150,
      end: 1200,
      running: false,
      steps: [{ kind: 'tool', key: 'c1', tool: { call: { type: 'tool_call', id: 'c1', name: 'read', input: { path: 'a.ts' } }, status: 'done', thread: 't' } }],
    },
    { kind: 'thinking', key: 'a2:0', text: '**', streaming: true, at: 1250 },
  ]
  const folded = folder.fold(items, options)
  tracker.record('a2', [{ type: 'thinking', index: 0, text: '**', done: false }], folded)

  expect(tracker.plan('a2', [{ type: 'thinking', index: 0, text: '**Step 2**', done: false }], () => false)).toEqual({ kind: 'noop' })

  const livePatch = tracker.plan('a2', [{ type: 'thinking', index: 0, text: '**Step 2**\nInspecting diff', done: false }], () => false)
  expect(livePatch.kind).toBe('turn')
  if (livePatch.kind === 'turn') {
    expect(livePatch.head.thought).toEqual({ key: 'a2:0', body: 'Inspecting diff' })
  }

  expect(tracker.plan('a2', [{ type: 'thinking', index: 0, text: '**Step 2**', done: false }], () => false)).toEqual({ kind: 'full' })
})


test('expanded thinking and tool input patch their own rows, including a change in the turn summary', () => {
  const options: FoldOptions = { older: false, running: true, waiting: false, streaming: true, started: 1, nested: [], open: () => true }
  const tracker = new StreamTracker(block => ({ kind: 'tool', key: block.id, tool: {
    call: { type: 'tool_call', id: block.id, name: block.name, input: JSON.parse(block.input) }, status: 'pending', thread: 'chat',
  } }))
  const prompt: Item = { kind: 'user', key: 'u', opens: 'u', parts: [], steer: false, at: 1 }
  const thinking: Item = { kind: 'thinking', key: 'u:0', streaming: true, text: 'One', at: 2 }
  const items = [prompt, thinking]
  tracker.record('u', [{ type: 'thinking', index: 0, text: 'One' }], foldTurns(items, options), items)
  expect(tracker.plan('u', [{ type: 'thinking', index: 0, text: 'One more' }], options.open)).toEqual({
    kind: 'item', rowKey: 'thinking:u:0', item: { ...thinking, text: 'One more' },
  })
  const block: LiveBlock = { type: 'tool', index: 1, id: 'cmd', name: 'shell', input: '{}' }
  const tools: Item = { kind: 'tools', key: 'g:cmd', start: 2, end: 3, running: true, steps: [
    { kind: 'tool', key: 'cmd', tool: { call: { type: 'tool_call', id: 'cmd', name: 'shell', input: {} }, status: 'pending', thread: 'chat' } },
  ] }
  const work = [prompt, tools]
  tracker.record('u', [block], foldTurns(work, options), work)
  const input = { command: 'bun test' }
  const result = tracker.plan('u', [{ ...block, input: JSON.stringify(input) }], options.open)
  expect(result).toMatchObject({ kind: 'item', rowKey: 'tools:g:cmd', item: { steps: [{ tool: { call: { input } } }] } })
  expect(result.kind === 'item' && result.head?.summary).toContain('test')
})

test('a full rolling tool log updates only the open tool group even without live blocks', () => {
  const tracker = new StreamTracker()
  const tool = { call: { type: 'tool_call' as const, id: 'cmd', name: 'read', input: {} }, status: 'running' as const, thread: 'chat' }
  const item: Item = { kind: 'tools', key: 'g', start: 1, end: 2, running: true, steps: [{ kind: 'tool', key: 'cmd', tool }] }
  tracker.record('u', [], [{ kind: 'item', key: item.key, item, rail: true, last: false }])
  const logs = new Map([['cmd', ['a', 'b', 'c', 'd']]])
  expect(tracker.progress(logs)).toHaveLength(1)
  expect(tracker.progress(logs)).toEqual([])
  logs.set('cmd', ['b', 'c', 'd', 'e'])
  expect(tracker.progress(logs)).toMatchObject([{ key: 'g', steps: [{ tool: { progress: ['b', 'c', 'd', 'e'] } }] }])
})
