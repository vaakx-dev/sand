import type { Thread, Threads } from '@sand/web-client/contract'
import { expect, test } from 'bun:test'
import { subagentSummary, waitingLabel } from '../src/rows/subagents'

const fakeThread = (id: string, title: string, extra: Partial<Thread> = {}): Thread =>
  ({
    id,
    info: { title },
    running: false,
    turn: false,
    ...extra,
  }) as Thread

test('formats waiting-on-subagents label with optional waiting descendant count and named child descendants', () => {
  expect(waitingLabel({ running: 1, waiting: 0 })).toBe('Waiting on 1 subagent')
  expect(waitingLabel({ running: 3, waiting: 0 })).toBe('Waiting on 3 subagents')
  expect(waitingLabel({ running: 2, waiting: 1 })).toBe('Waiting on 2 subagents (1 needs you)')
  expect(waitingLabel({ running: 2, waiting: 2 })).toBe('Waiting on 2 subagents (2 need you)')
  expect(waitingLabel({ running: 1, waiting: 0, name: 'JS Engine', descendants: 2 })).toBe('Waiting on JS Engine (2 subagents)')
  expect(waitingLabel({ running: 1, waiting: 1, name: 'JS Engine', descendants: 2 })).toBe(
    'Waiting on JS Engine (2 subagents, 1 needs you)',
  )
})

test('subagentSummary detects an idle direct child with running grandchildren', () => {
  const root = fakeThread('root', 'Root')
  const jsEngine = fakeThread('js-engine', 'JS Engine')
  const vm = fakeThread('js-vm', 'js-vm', { running: true })
  const unicode = fakeThread('js-unicode', 'js-unicode', {
    running: true,
    waiting: { kind: 'permission', call: 'c1', title: 'Run' },
  })
  const byParent: Record<string, Thread[]> = {
    root: [jsEngine],
    'js-engine': [vm, unicode],
  }
  const threads = { children: (id: string) => byParent[id] ?? [] } as Threads

  expect(subagentSummary(threads, root)).toEqual({ running: 1, waiting: 1, name: 'JS Engine', descendants: 2 })
})
