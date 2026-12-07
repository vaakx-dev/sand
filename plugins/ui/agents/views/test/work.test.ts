import type { AgentChildSummary, AgentSummary } from '@sand/agents/contract'
import { expect, test } from 'bun:test'
import { parseHTML } from 'linkedom'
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
  expect(statusLine(replying)).toBe('Working · 2 subs')
  expect(workingSince(replying)).toBe(300)
  expect(botStatus(replying)).toBe('running')

  const oneChild = agent({ activeSubagents: 1, activeDescendants: 1, activeChildren: [child({ id: 'c1', updated: 200 })] })
  expect(statusLine(oneChild)).toBe('1 sub')
  expect(workingSince(oneChild)).toBe(200)
  expect(botStatus(oneChild)).toBe('running')

  expect(statusLine(agent({ status: 'working' }))).toBe('Working')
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
  expect(faceStateOf(busy, { childWaiting: false })).toBe('running')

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
        role: 'internal',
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
  expect(faceStateOf(withGrandchildren)).toBe('running')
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
        role: 'internal',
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

test('activityChips breaks down own work, internal bots, subagents, and background jobs and marks job-only agents running', async () => {
  const jobOnly = agent({ status: 'idle', activeJobs: 1, busySince: 900 })
  expect(working(jobOnly)).toBe(true)
  expect(botStatus(jobOnly)).toBe('running')
  expect(faceStateOf(jobOnly)).toBe('running')
  expect(workingSince(jobOnly)).toBe(900)
  expect(activityChips(jobOnly)).toEqual([{ kind: 'job', icon: 'term', label: '1 job', tone: 'warning' }])

  const mixed = agent({
    status: 'working',
    activeInternal: 1,
    activeSubagents: 3,
    activeJobs: 2,
    activeDescendants: 4,
    busySince: 400,
  })
  expect(activityChips(mixed)).toEqual([
    { kind: 'working', icon: 'working', label: 'Working', tone: 'info' },
    { kind: 'internal', icon: 'bot', label: '1 bot', tone: 'info' },
    { kind: 'subagent', icon: 'sparkles', label: '3 subs', tone: 'success' },
    { kind: 'job', icon: 'term', label: '2 jobs', tone: 'warning' },
  ])
  expect(statusLine(mixed)).toBe('Working · 1 bot · 3 subs · 2 jobs')

  expect(activityChips(agent())).toEqual([])

  const { document, window } = parseHTML('<html><body></body></html>')
  Object.assign(globalThis, {
    document,
    window,
    Node: window.Node,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    SVGElement: window.SVGElement,
    DocumentFragment: window.DocumentFragment,
    Comment: window.Comment,
    Text: window.Text,
  })
  const { kit } = await import('../../../look/kit/src/kit')
  const view = activityChipsView(kit, activityChips(mixed))
  expect(view.children.length).toBe(4)
  expect(view.textContent).toBe('Working1 bot3 subs2 jobs')
  expect(view.children[0]?.className).toContain('ui-pill')
  expect(view.children[0]?.className).toContain('ui-metric')
  expect(view.children[0]?.className).toContain('bg-neutral-800')
  expect(view.children[0]?.className).toContain('text-neutral-400')
  expect(view.children[0]?.querySelector('.ui-status-dot')?.className).toContain('bg-neutral-100')
  expect(view.children[2]?.querySelector('.ui-status-dot')?.className).toContain('bg-neutral-100')
  expect(view.children[3]?.querySelector('.ui-status-dot')?.className).toContain('bg-neutral-600')
})

