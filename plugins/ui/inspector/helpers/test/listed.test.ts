import { startedAgents } from '@sand/threads-home/contract'
import type { Thread } from '@sand/web-client/contract'
import { expect, test } from 'bun:test'
import { listedSubagents } from '../src/listed'

interface Shape {
  parent: string | null
  created: number
  updated?: number
  running?: boolean
}

const subagent = (id: string, { parent, created, updated = created, running = false }: Shape): Thread => ({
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
  jobs: new Map(),
  live: [],
  tools: { running: new Map(), results: new Map(), logs: new Map() },
  pending: [],
  version: 0,
})

const BOT_STARTED: Record<string, string> = { courier: 'scout-bot' }

const owners = { owner: (thread: string) => (BOT_STARTED[thread] ? { id: BOT_STARTED[thread], label: 'Scout', color: 'teal' } : undefined) }

const listedUnder = (threads: Thread[]) => {
  const startedBy = startedAgents(threads, owners)
  return (owner: string) => listedSubagents(startedBy(owner)).map(thread => thread.id)
}

test('a starter lists its running subagents newest first, then its last four finished, latest finish first', () => {
  const finished = [
    subagent('first', { parent: 'notes', created: 1, updated: 11 }),
    subagent('second', { parent: 'notes', created: 2, updated: 16 }),
    subagent('third', { parent: 'notes', created: 3, updated: 13 }),
    subagent('fourth', { parent: 'notes', created: 4, updated: 14 }),
    subagent('fifth', { parent: 'notes', created: 5, updated: 15 }),
  ]
  const running = [subagent('early', { parent: 'notes', created: 6, running: true }), subagent('late', { parent: 'notes', created: 7, running: true })]
  const elsewhere = subagent('stray', { parent: 'other', created: 8, running: true })

  expect(listedUnder([...finished, ...running, elsewhere])('notes')).toEqual(['late', 'early', 'second', 'fifth', 'fourth', 'third'])
})

test("a bot's subagents list under the bot, and a subagent's own subagents under it, not its starter", () => {
  const courier = subagent('courier', { parent: null, created: 1, running: true })
  const runner = subagent('runner', { parent: 'courier', created: 2, running: true })
  const listed = listedUnder([courier, runner])

  expect(listed('scout-bot')).toEqual(['courier'])
  expect(listed('courier')).toEqual(['runner'])
})
