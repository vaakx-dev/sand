import { botsGroups } from '../src/web/sidebar'
import type { Parts } from '../src/web/parts'
import { mount } from './mount'
import type { AgentChildSummary, AgentSummary } from '@sand/agents/contract'
import { expect, test } from 'bun:test'
import { activityChips, activityChipsView, botStatus, faceStateOf, statusLine, working, workingSince } from '../src/web/work'

function child(extra: Partial<AgentChildSummary> = {}): AgentChildSummary {
  return {
    id: 'child-1',
    role: 'sub',
    parent: 'harbor',
    name: 'Tide checker',
    initial: 'T',
    color: 'gold',
    status: 'working',
    paused: false,
    spent: 0,
    created: 100,
    updated: 100,
    talked: 1,
    ...extra,
  }
}

function agent(extra: Partial<AgentSummary> = {}): AgentSummary {
  return {
    id: 'harbor',
    role: 'bot',
    name: 'Harbor',
    initial: 'H',
    color: 'sky',
    computer: 'this-pc',
    folders: [],
    paused: false,
    budget: null,
    turnsPerHour: null,
    turnsPerDay: null,
    tokensPerHour: null,
    tokensPerDay: null,
    model: null,
    effort: null,
    speed: null,
    created: 1,
    updated: 1,
    talked: 1,
    status: 'idle',
    spent: 0,
    spentOwn: 0,
    activeChildren: [],
    recentChildren: [],
    childCount: 0,
    last: { entry: 'ask', role: 'user', text: 'Check the harbour schedule', at: 500 },
    ...extra,
  }
}

test('an agent line summarizes active children, own status, and earliest start time', () => {
  const replying = agent({
    status: 'working',
    activeSubagents: 2,
    activeDescendants: 2,
    activeChildren: [child({ id: 'c1', updated: 300 }), child({ id: 'c2', updated: 450 })],
  })
  expect(statusLine(replying)).toBe('2 subs')
  expect(workingSince(replying)).toBe(300)
  expect(botStatus(replying)).toBe('running')

  const oneChild = agent({ activeSubagents: 1, activeDescendants: 1, activeChildren: [child({ id: 'c1', updated: 200 })] })
  expect(statusLine(oneChild)).toBe('1 sub')
  expect(workingSince(oneChild)).toBe(200)
  expect(botStatus(oneChild)).toBe('running')

  expect(statusLine(agent({ status: 'working' }))).toBe('Check the harbour schedule')
  expect(workingSince(agent({ status: 'working' }))).toBe(500)
  expect(statusLine(agent({ status: 'failed' }))).toBe('Failed')
  expect(statusLine(agent())).toBe('Check the harbour schedule')
  expect(workingSince(agent())).toBeUndefined()
})

test('an agent shows waiting when itself, its chat, or an active child needs the user', () => {
  const busy = agent({ activeChildren: [child({ id: 'c1', status: 'working' })] })
  expect(botStatus(busy, { childWaiting: true })).toBe('waiting')
  expect(faceStateOf(busy, { childWaiting: true })).toBe('waiting')
  expect(botStatus(busy, { childWaiting: false })).toBe('running')
  expect(faceStateOf(busy, { childWaiting: false })).toBeUndefined()
  expect(faceStateOf(agent({ status: 'working' }))).toBe('running')

  const asking = agent({
    activeChildren: [child({ id: 'c2', name: 'Tide tables', status: 'waiting' })],
  })
  expect(botStatus(asking)).toBe('waiting')
  expect(statusLine(asking)).toBe('Tide tables needs you')
})

test('a top-level agent reflects active and waiting descendants at any depth and prefers busySince', () => {
  const withGrandchildren = agent({
    status: 'idle',
    activeDescendants: 2,
    activeSubagents: 2,
    busySince: 120,
    activeChildren: [
      child({
        id: 'js-engine',
        role: 'sub',
        name: 'JS Engine',
        status: 'idle',
        updated: 400,
        activeDescendants: 2,
        activeDescendantList: [
          { id: 'js-vm', name: 'js-vm', role: 'sub', parent: 'js-engine', status: 'working' },
          { id: 'js-unicode', name: 'js-unicode', role: 'sub', parent: 'js-engine', status: 'working' },
        ],
      }),
    ],
  })

  expect(working(withGrandchildren)).toBe(true)
  expect(botStatus(withGrandchildren)).toBe('running')
  expect(faceStateOf(withGrandchildren)).toBeUndefined()
  expect(workingSince(withGrandchildren)).toBe(120)
  expect(statusLine(withGrandchildren)).toBe('2 subs')

  const waitingGrandchild = agent({
    status: 'idle',
    activeDescendants: 2,
    waitingDescendants: 1,
    busySince: 120,
    activeChildren: [
      child({
        id: 'js-engine',
        role: 'sub',
        name: 'JS Engine',
        status: 'idle',
        activeDescendants: 2,
        waitingDescendants: 1,
        activeDescendantList: [
          { id: 'js-vm', name: 'js-vm', role: 'sub', parent: 'js-engine', status: 'working' },
          { id: 'js-unicode', name: 'js-unicode', role: 'sub', parent: 'js-engine', status: 'waiting', waiting: 'permission' },
        ],
      }),
    ],
  })

  expect(botStatus(waitingGrandchild)).toBe('waiting')
  expect(faceStateOf(waitingGrandchild)).toBe('waiting')
  expect(statusLine(waitingGrandchild)).toBe('js-unicode needs you')

  const summaryOnly = agent({ status: 'idle', activeDescendants: 1, waitingDescendants: 1, busySince: 250 })
  expect(botStatus(summaryOnly)).toBe('waiting')
  expect(workingSince(summaryOnly)).toBe(250)
  expect(statusLine(summaryOnly)).toBe('1 agent needs you')
})

test('activityChips lists only active subagents and background jobs without status dots', async () => {
  const jobOnly = agent({ status: 'idle', activeJobs: 1, busySince: 900 })
  expect(working(jobOnly)).toBe(true)
  expect(botStatus(jobOnly)).toBe('running')
  expect(faceStateOf(jobOnly)).toBeUndefined()
  expect(workingSince(jobOnly)).toBe(900)
  expect(activityChips(jobOnly)).toEqual([{ kind: 'job', icon: 'term', label: '1 job' }])

  const mixed = agent({
    status: 'working',
    activeSubagents: 3,
    activeJobs: 2,
    activeDescendants: 3,
    busySince: 400,
  })
  expect(activityChips(mixed)).toEqual([
    { kind: 'subagent', icon: 'sparkles', label: '3 subs' },
    { kind: 'job', icon: 'term', label: '2 jobs' },
  ])
  expect(statusLine(mixed)).toBe('3 subs · 2 jobs')

  expect(activityChips(agent({ status: 'working' }))).toEqual([])
  expect(activityChips(agent())).toEqual([])

  const { kit } = await import('../../../look/kit/src/kit')
  const host = mount(activityChipsView(kit, activityChips(mixed)))
  const view = host.firstElementChild!
  expect(view.children.length).toBe(2)
  expect(view.textContent).toBe('3 subs2 jobs')
  expect(view.querySelectorAll('.ui-status-dot').length).toBe(0)
  expect(view.querySelectorAll('svg').length).toBe(2)
})

test('background activity replaces only the affected bot row', () => {
  const items = [agent({ activeSubagents: 12 }), agent({ id: 'orchard', name: 'Orchard' })]
  const groups = botsGroups({ ctx: { kit: {} }, store: { bots: () => items }, chat: () => undefined } as unknown as Parts)
  const original = groups()
  const before = original[0]!.rows
  items[0] = agent({ activeSubagents: 12, spent: 1 })
  expect(groups()).toBe(original)
  items[0] = agent({ activeSubagents: 13 })
  const after = groups()[0]!.rows
  expect(after[0]).not.toBe(before[0])
  expect(after[1]).toBe(before[1])
})
