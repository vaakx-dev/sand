import { startedAgents } from '@sand/threads-home/contract'
import type { Thread } from '@sand/web-client/contract'
import { expect, test } from 'bun:test'
import { subagentGroups, type SubagentNode } from '../src/listed'

interface Shape {
  parent: string | null
  created: number
  updated?: number
  running?: boolean
  waiting?: boolean
}

const subagent = (id: string, { parent, created, updated = created, running = false, waiting = false }: Shape): Thread => ({
  id,
  device: 'desk',
  info: {
    id,
    created,
    cwd: '/work/garden',
    project: null,
    head: null,
    kind: 'agent',
    parent,
    origin: 'agent',
    title: id,
    talked: created,
    seen: true,
    pinned: false,
    archived: null,
    snoozed: null,
    position: null,
    updated,
    messages: 1,
  },
  entries: new Map(),
  loaded: true,
  running,
  turn: running,
  childWaiting: false,
  ...(waiting && { waiting: { kind: 'question' as const, call: 'c1', title: 'Which one?' } }),
  jobs: new Map(),
  live: [],
  tools: { running: new Map(), results: new Map(), logs: new Map() },
  pending: [],
  version: 0,
})

const BOT_STARTED: Record<string, string> = { courier: 'scout-bot' }

const owners = { owner: (thread: string) => (BOT_STARTED[thread] ? { id: BOT_STARTED[thread], label: 'Scout', color: 'teal' } : undefined) }

interface TreeShape {
  id: string
  children: TreeShape[]
}

const shapeOf = (nodes: SubagentNode[]): TreeShape[] => nodes.map(node => ({ id: node.thread.id, children: shapeOf(node.children) }))

const groupsUnder = (threads: Thread[]) => {
  const startedBy = startedAgents(threads, owners)
  return (owner: string) => {
    const { running, finished } = subagentGroups(startedBy, owner)
    return { running: shapeOf(running), finished: finished.map(thread => thread.id) }
  }
}

test('separates active subagents into a nested tree and keeps the last four finished direct subagents flat', () => {
  const finished = [
    subagent('first', { parent: 'notes', created: 1, updated: 11 }),
    subagent('second', { parent: 'notes', created: 2, updated: 16 }),
    subagent('third', { parent: 'notes', created: 3, updated: 13 }),
    subagent('fourth', { parent: 'notes', created: 4, updated: 14 }),
    subagent('fifth', { parent: 'notes', created: 5, updated: 15 }),
  ]
  const running = [
    subagent('early', { parent: 'notes', created: 6, running: true }),
    subagent('late', { parent: 'notes', created: 7, running: true }),
    subagent('grandchild', { parent: 'late', created: 8, running: true, waiting: true }),
    subagent('done-grandchild', { parent: 'late', created: 9, updated: 99 }),
  ]
  const elsewhere = subagent('stray', { parent: 'other', created: 10, running: true })

  expect(groupsUnder([...finished, ...running, elsewhere])('notes')).toEqual({
    running: [
      { id: 'late', children: [{ id: 'grandchild', children: [] }] },
      { id: 'early', children: [] },
    ],
    finished: ['second', 'fifth', 'fourth', 'third'],
  })
})

test("nests a bot's active descendant subagents beneath its direct subagent", () => {
  const courier = subagent('courier', { parent: null, created: 1, running: true })
  const runner = subagent('runner', { parent: 'courier', created: 2, running: true })
  const groups = groupsUnder([courier, runner])

  expect(groups('scout-bot')).toEqual({
    running: [{ id: 'courier', children: [{ id: 'runner', children: [] }] }],
    finished: [],
  })
  expect(groups('courier')).toEqual({
    running: [{ id: 'runner', children: [] }],
    finished: [],
  })
})
