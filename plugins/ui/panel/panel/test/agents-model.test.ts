import { agentChangeWire, type AgentChildSummary } from '@sand/agents/contract'
import { describe, expect, test } from 'bun:test'
import { agentsStore } from '../src/agents/store'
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

test('open parents share a fetch, coalesce matching changes and release the last subscription', async () => {
  const replies: ReturnType<typeof Promise.withResolvers<AgentChildSummary[]>>[] = []
  const handlers = new Set<(agent: AgentChildSummary) => void>()
  const ctx = {
    on: () => () => {},
    agents: { get: () => ({ childCount: 2 }) },
    wire: {
      ready: () => true,
      on(event: unknown, handler: (agent: AgentChildSummary) => void) {
        if (event === agentChangeWire) handlers.add(handler)
        return () => handlers.delete(handler)
      },
      call() {
        const reply = Promise.withResolvers<AgentChildSummary[]>()
        replies.push(reply)
        return reply.promise
      },
    },
  } as unknown as Parameters<typeof agentsStore>[0]
  const store = agentsStore(ctx)
  const worker = child({ id: 'screen', name: 'Design' })
  const notify = (parent: string) => handlers.forEach(handler => handler({ ...worker, parent }))
  const stop = store.watch(worker.parent, () => {})
  const close = store.watch(worker.parent, () => {})
  stop()
  notify('another')
  replies[0]!.resolve([worker])
  await Bun.sleep(300)
  expect(store.children(worker.parent)).toEqual({ items: [worker], more: true })
  expect(replies).toHaveLength(1)
  for (const handler of handlers) handler({ ...worker, name: 'Updated' })
  expect(store.children(worker.parent)?.items[0]?.name).toBe('Updated')
  store.more(worker.parent)
  notify(worker.parent)
  notify(worker.parent)
  expect(replies).toHaveLength(2)
  replies[1]!.resolve([child({ id: 'docs', name: 'Docs' })])
  await Bun.sleep(0)
  expect(store.children(worker.parent)?.more).toBe(false)
  await Bun.sleep(300)
  expect(replies).toHaveLength(3)
  close()
  replies[2]!.resolve([worker])
  notify(worker.parent)
  await Bun.sleep(300)
  expect(store.children(worker.parent)).toBeUndefined()
  expect(handlers.size).toBe(0)
  expect(replies).toHaveLength(3)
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
