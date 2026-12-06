import type { AgentChildSummary } from '@sand/agents/contract'
import { describe, expect, test } from 'bun:test'
import { groupChildren, statusBadgeOf } from '../src/model'

const child = (overrides: Partial<AgentChildSummary> & Pick<AgentChildSummary, 'id' | 'role' | 'name'>): AgentChildSummary => ({
  parent: 'parent-1',
  initial: overrides.name[0]?.toUpperCase() ?? 'A',
  color: 'gold',
  status: 'idle',
  paused: false,
  spent: 0,
  created: 100,
  updated: 100,
  talked: 0,
  ...overrides,
})

describe('agents panel model', () => {
  test('partitions internal and sub agents with active agents first, then most recent', () => {
    const items = [
      child({ id: 'i1', role: 'internal', name: 'Old Idle', status: 'idle', updated: 10 }),
      child({ id: 'i2', role: 'internal', name: 'Active Worker', status: 'working', updated: 5 }),
      child({ id: 'i3', role: 'internal', name: 'New Idle', status: 'idle', updated: 50 }),
      child({ id: 's1', role: 'sub', name: 'Done Sub', status: 'idle', finishedAt: 40 }),
      child({ id: 's2', role: 'sub', name: 'Waiting Sub', status: 'waiting', waiting: 'permission', updated: 1 }),
    ]

    const grouped = groupChildren(items, '')
    expect(grouped.internal.map(item => item.id)).toEqual(['i2', 'i3', 'i1'])
    expect(grouped.sub.map(item => item.id)).toEqual(['s2', 's1'])
  })

  test('filters both groups by name or role case-insensitively', () => {
    const items = [
      child({ id: 'i1', role: 'internal', name: 'Researcher' }),
      child({ id: 's1', role: 'sub', name: 'Builder' }),
    ]

    expect(groupChildren(items, 'research').internal.map(item => item.id)).toEqual(['i1'])
    expect(groupChildren(items, 'research').sub).toEqual([])
    expect(groupChildren(items, 'SUB').sub.map(item => item.id)).toEqual(['s1'])
  })

  test('formats paused and status badges', () => {
    expect(statusBadgeOf('working', true)).toEqual({ label: 'Paused', tone: 'neutral' })
    expect(statusBadgeOf('failed', false)).toEqual({ label: 'Failed', tone: 'danger' })
  })
})
