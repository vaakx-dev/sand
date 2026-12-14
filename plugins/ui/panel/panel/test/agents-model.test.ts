import type { AgentChildSummary } from '@sand/agents/contract'
import { describe, expect, test } from 'bun:test'
import { childBadgeOf, descendantRowsOf, groupChildren, isAgentActive, statusBadgeOf } from '../src/agents/model'

const child = (overrides: Partial<AgentChildSummary> & Pick<AgentChildSummary, 'id' | 'name'>): AgentChildSummary => ({
  role: 'sub',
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
  test('orders subagents with active agents first, then most recent', () => {
    const items = [
      child({ id: 's1', name: 'Old Idle', status: 'idle', updated: 10 }),
      child({ id: 's2', name: 'Active Worker', status: 'working', updated: 5 }),
      child({ id: 's3', name: 'Done Sub', status: 'idle', finishedAt: 40 }),
      child({ id: 's4', name: 'Waiting Sub', status: 'waiting', waiting: 'permission', updated: 1 }),
    ]

    expect(groupChildren(items, '').map(item => item.id)).toEqual(['s2', 's4', 's3', 's1'])
  })

  test('filters subagents by name or role case-insensitively', () => {
    const items = [
      child({ id: 's1', name: 'Researcher' }),
      child({ id: 's2', name: 'Builder' }),
    ]

    expect(groupChildren(items, 'research').map(item => item.id)).toEqual(['s1'])
    expect(groupChildren(items, 'SUB').map(item => item.id)).toEqual(['s2', 's1'])
  })

  test('formats paused and status badges', () => {
    expect(statusBadgeOf('working', true)).toEqual({ label: 'Paused', tone: 'neutral' })
    expect(statusBadgeOf('failed', false)).toEqual({ label: 'Failed', tone: 'danger' })
  })

  test('treats subagents with active descendants as active, formats descendant badges, and filters by descendant name', () => {
    const parent = child({
      id: 'js-engine',
      name: 'JS Engine',
      status: 'idle',
      updated: 1,
      activeDescendants: 2,
      activeDescendantList: [
        { id: 'js-vm', name: 'js-vm', role: 'sub', parent: 'js-engine', status: 'working' },
        { id: 'js-unicode', name: 'js-unicode', role: 'sub', parent: 'js-vm', status: 'waiting', waiting: 'permission' },
      ],
    })
    const idle = child({ id: 'other', name: 'Newer Idle', status: 'idle', updated: 99 })

    expect(isAgentActive(parent)).toBe(true)
    expect(groupChildren([idle, parent], '').map(item => item.id)).toEqual(['js-engine', 'other'])
    expect(groupChildren([idle, parent], 'js-vm').map(item => item.id)).toEqual(['js-engine'])
    expect(childBadgeOf(parent)).toEqual({ label: '2 subagents', tone: 'run' })
    expect(childBadgeOf({ ...parent, waitingDescendants: 1 })).toEqual({ label: 'Waiting · 1', tone: 'warning' })
    expect(descendantRowsOf(parent.id, parent.activeDescendantList).map(({ item, depth }) => [item.id, depth])).toEqual([
      ['js-vm', 1],
      ['js-unicode', 2],
    ])
  })
})
