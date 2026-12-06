import { RECENT_CHILDREN_LIMIT, type AgentChildSummary } from '@sand/agents/contract'
import type { Thread } from '@sand/web-client/contract'
import { expect, test } from 'bun:test'
import { childSections, childStatus, mergeSnapshot } from '../src/listed'

const child = (id: string, overrides: Partial<AgentChildSummary> = {}): AgentChildSummary => ({
  id,
  role: 'sub',
  parent: 'lead',
  name: id,
  initial: id.slice(0, 1).toUpperCase(),
  color: 'sky',
  status: 'idle',
  paused: false,
  spent: 0,
  created: 1,
  updated: 1,
  talked: 1,
  ...overrides,
})

test('orders active children by updated, caps shared sub and internal recent children at 4, and deduplicates active ids', () => {
  const active = [
    child('early-sub', { role: 'sub', status: 'working', updated: 10 }),
    child('waiting-internal', { role: 'internal', status: 'waiting', updated: 20 }),
  ]
  const recent = [
    child('waiting-internal', { role: 'internal', status: 'idle', updated: 99, finishedAt: 99 }),
    child('first', { role: 'sub', finishedAt: 11, updated: 11 }),
    child('second', { role: 'internal', finishedAt: 16, updated: 16 }),
    child('third', { role: 'sub', finishedAt: 13, updated: 13 }),
    child('fourth', { role: 'internal', finishedAt: 14, updated: 14 }),
    child('fifth', { role: 'sub', finishedAt: 15, updated: 15 }),
  ]

  const result = childSections({ activeChildren: active, recentChildren: recent, childCount: 9 })

  expect(result.active.map(item => item.id)).toEqual(['waiting-internal', 'early-sub'])
  expect(result.recent.map(item => item.id)).toEqual(['second', 'fifth', 'fourth', 'third'])
  expect(result.recent.length).toBe(RECENT_CHILDREN_LIMIT)
  expect(result.total).toBe(9)
})

test('maps agent child statuses to shell row statuses', () => {
  expect(childStatus(child('a', { status: 'working' }))).toBe('running')
  expect(childStatus(child('b', { status: 'waiting' }))).toBe('waiting')
  expect(childStatus(child('c', { status: 'failed' }))).toBe('failed')
  expect(childStatus(child('d', { status: 'idle' }))).toBe('done')
})

test('merges thread-backed subagents into an empty or partial snapshot without duplicating unified children', () => {
  const subThread = (id: string, title: string, extra: Partial<Thread> = {}): Thread =>
    ({
      id,
      device: 'home',
      info: { id, created: 10, updated: 50, talked: 50, cwd: '', project: null, head: null, kind: 'agent', parent: 'internal-1', origin: null, title, seen: true, pinned: false, archived: null, snoozed: null, position: null },
      entries: new Map(),
      loaded: true,
      running: false,
      turn: false,
      jobs: new Map(),
      childWaiting: false,
      live: [],
      tools: { running: new Map(), results: new Map(), logs: new Map() },
      pending: [],
      version: 1,
      ...extra,
    }) as Thread

  const merged = mergeSnapshot(
    'internal-1',
    { activeChildren: [child('u1', { status: 'working', updated: 20 })], recentChildren: [], childCount: 1 },
    [subThread('u1', 'Duplicate', { running: true }), subThread('t1', 'Active Sub', { running: true, started: 60 }), subThread('t2', 'Done Sub')],
  )

  const sections = childSections(merged)
  expect(sections.active.map(item => item.id)).toEqual(['t1', 'u1'])
  expect(sections.recent.map(item => item.id)).toEqual(['t2'])
  expect(sections.total).toBe(3)
})
