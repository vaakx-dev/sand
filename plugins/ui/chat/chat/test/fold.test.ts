import { describe, expect, test } from 'bun:test'
import type { ToolCallBlock } from '@sand/chats/contract'
import type { Item } from '@sand/transcript/contract'
import { foldTurns, TurnFolder, type FoldOptions } from '../src/turns/fold'

const options: FoldOptions = { older: false, running: false, waiting: false, streaming: false, started: undefined, nested: [], open: () => false }

const user = (key: string, at: number): Item => ({ kind: 'user', key, parts: [{ kind: 'text', text: key }], steer: false, at, opens: key })
const thinking = (key: string, at: number): Item => ({ kind: 'thinking', key, text: key, streaming: false, at })
const text = (key: string, at: number): Item => ({ kind: 'text', key, text: key, streaming: false, at })
const custom = (key: string, at: number): Item => ({ kind: 'custom', key, entry: { id: key, session: 's', parent: null, at, type: 'bot-change', data: {}, seq: 1 } })

describe('foldTurns', () => {
  test('"Worked for" ends at the turn\'s reply, not at entries added after it', () => {
    const items = [user('u1', 1_000), thinking('u1:0', 2_000), text('u1:1', 7_000), custom('later', 90_000)]
    const head = foldTurns(items, options).find(shown => shown.kind === 'turn')
    expect(head).toMatchObject({ start: 1_000, end: 7_000 })
  })

  test('a running turn shows its newest thought that has a body, and a finished one shows none', () => {
    const titled = (key: string, text: string): Item => ({ kind: 'thinking', key, text, streaming: false, at: 2_000 })
    const group: Item = { kind: 'tools', key: 'g', start: 2_000, end: 3_000, running: false, steps: [{ kind: 'thinking', key: 'g:0', text: '**Reading the parser**\nThe last line has no newline.', streaming: false }] }
    const items = [user('u1', 1_000), titled('u1:0', 'Check the parser first.'), group, titled('u1:2', '**Fixing it**')]
    const headOf = (running: boolean) => foldTurns(items, { ...options, running }).find(shown => shown.kind === 'turn')
    expect(headOf(true)).toMatchObject({ thought: { key: 'g:0', body: 'The last line has no newline.' } })
    expect(headOf(false)).toMatchObject({ thought: undefined })
  })

  describe('a reply followed by something that arrived mid-turn stays out of the fold', () => {
    const steer: Item = { kind: 'user', key: 'steer', parts: [{ kind: 'text', text: 'steer' }], steer: true, at: 5_000 }
    const ending: Item = { kind: 'notice', key: 'ending', text: 'Interrupted', tone: 'dim' }
    const shownKeys = (items: Item[]) => foldTurns([{ ...custom('notified', 1_000), opens: 'notified' }, ...items], options).flatMap(shown => (shown.kind === 'item' ? [shown.key] : []))

    test('a notification', () => {
      const items = [thinking('t1', 2_000), text('first reply', 3_000), custom('notified again', 4_000), thinking('t2', 5_000), text('second reply', 6_000)]
      expect(shownKeys(items)).toEqual(['notified', 'first reply', 'notified again', 'second reply'])
    })

    test('a steer, with a notice between them', () => {
      const items = [thinking('t1', 2_000), text('first reply', 3_000), ending, steer, thinking('t2', 6_000), text('second reply', 7_000)]
      expect(shownKeys(items)).toEqual(['notified', 'first reply', 'steer', 'second reply'])
    })

    test('short progress before more work and a steer', () => {
      const items = [text('narration', 2_000), thinking('t1', 3_000), steer, text('reply', 6_000)]
      expect(shownKeys(items)).toEqual(['notified', 'narration', 'steer', 'reply'])
    })

    test('both short and formatted messages sent with tool calls', () => {
      const said = (key: string, body: string, at: number): Item => ({ kind: 'text', key, text: body, streaming: false, at })
      const call = (key: string, at: number): Item => ({ kind: 'tools', key, start: at, end: at, running: false, steps: [{ kind: 'tool', key: `${key}:0`, tool: { call: { type: 'tool_call', id: key, name: 'sleep', input: {} }, status: 'done', thread: 't' } }] })
      const items = [
        said('narration', 'Let me check that.', 2_000),
        call('read', 2_500),
        said('formatted reply', '## Fixed\n- The parser keeps the last line.', 3_000),
        call('sleep', 3_500),
        custom('notified again', 4_000),
        text('second reply', 5_000),
      ]
      expect(shownKeys(items)).toEqual(['notified', 'narration', 'formatted reply', 'notified again', 'second reply'])
    })
  })

  test('work splits around live messages and stays independently expandable in history', () => {
    const call = (key: string, start: number): Item => ({
      kind: 'tools', key, start, end: start + 500, running: false,
      steps: [{ kind: 'tool', key, tool: { call: { type: 'tool_call', id: key, name: 'read', input: { path: key } }, status: 'done', thread: 't' } }],
    })
    const folder = new TurnFolder()
    const live = { ...options, running: true, streaming: true, started: 1000 }
    const items = [user('question', 1000), call('first', 1100), text('update', 3000), call('second', 3000), text('progress', 6000), call('third', 6000)]
    const streaming: Item = { kind: 'text', key: 'update', text: 'Checking', streaming: true, at: 2500 }
    expect(folder.fold([...items.slice(0, 2), streaming], live).at(-1)).toMatchObject({ item: streaming, rail: false })
    const active = folder.fold(items, live)
    expect(active.map(entry => entry.key)).toEqual(['question', 'turn:question', 'update', 'turn:update', 'progress', 'turn:progress'])
    expect(active.filter(entry => entry.kind === 'turn')).toMatchObject([
      { phase: 'done', start: 1000, end: 3000, summary: 'read 1 file' },
      { phase: 'done', start: 3000, end: 6000, summary: 'read 1 file' },
      { phase: 'working', start: 6000, summary: 'read 1 file' },
    ])
    const history = [...items, text('answer', 9000), user('next', 10000)]
    const closed = folder.fold(history, options)
    expect(closed.map(entry => entry.key)).toEqual([...active.map(entry => entry.key), 'answer', 'next'])
    expect(closed[5]).toMatchObject({ phase: 'done', start: 6000, end: 9000 })
    expect(new TurnFolder().fold(structuredClone(history), options)).toEqual(closed)
    const opened = folder.fold(history, { ...options, open: key => key === 'turn:update' })
    expect(opened.filter(entry => entry.kind === 'item' && entry.rail).map(entry => entry.key)).toEqual(['second'])
    expect(folder.fold(history, options)).toEqual(closed)
  })

  test('calls made inside a script count like top-level ones', () => {
    const nested = (id: string, name: string, path: string): ToolCallBlock => ({ type: 'tool_call', id, name, input: { path } })
    const script: ToolCallBlock = { type: 'tool_call', id: 's1', name: 'script', input: {} }
    const group: Item = { kind: 'tools', key: 'g', start: 2_000, end: 3_000, running: false, steps: [{ kind: 'tool', key: 's1', tool: { call: script, status: 'done', thread: 't' } }] }
    const calls = [nested('s1.0', 'edit', 'a.ts'), nested('s1.1', 'edit', 'b.ts'), nested('s2.0', 'edit', 'c.ts'), nested('s1.2', 'read', 'd.ts')]
    const head = foldTurns([user('u1', 1_000), group, text('u1:1', 7_000)], { ...options, nested: calls }).find(shown => shown.kind === 'turn')
    expect(head).toMatchObject({ summary: 'edited 2 files, read 1 file' })
  })
})
