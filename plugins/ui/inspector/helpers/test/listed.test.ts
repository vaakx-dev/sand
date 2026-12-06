import { RECENT_CHILDREN_LIMIT, type AgentChildSummary } from '@sand/agents/contract'
import { expect, test } from 'bun:test'
import { childSections, childStatus } from '../src/listed'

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
