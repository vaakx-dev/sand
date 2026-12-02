import type { Thread } from '@sand/web-client/contract'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { type Context, createApp } from 'drydock'
import { runningSubagents } from '../src/running'

interface Work {
  turn?: boolean
  jobs?: number
  children?: Thread[]
}

let app: Context

beforeEach(() => {
  app = createApp()
})

afterEach(() => app.dispose())

const subagent = (id: string, parent: string, created: number, { turn = false, jobs = 0, children = [] }: Work = {}): Thread => ({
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
    updated: created,
    messages: 1,
  },
  entries: new Map(),
  loaded: true,
  running: turn || jobs > 0 || children.some(child => child.running),
  turn,
  jobs: new Map(Array.from({ length: jobs }, (_, at) => [`job-${at}`, created])),
  live: [],
  tools: { running: new Map(), results: new Map(), logs: new Map() },
  pending: [],
  version: 0,
})

const listedUnder = (threads: Thread[]) => {
  const runningIn = runningSubagents(app, { list: () => threads })
  return (owner: string) => runningIn(owner).map(thread => thread.id)
}

test('an idle subagent stays listed under its starter while its own subagent runs, and the running one lists under it', () => {
  const digger = subagent('digger', 'planner', 2, { turn: true })
  const planner = subagent('planner', 'scout-bot', 1, { children: [digger] })
  const listed = listedUnder([planner, digger])

  expect(listed('scout-bot')).toEqual(['planner'])
  expect(listed('planner')).toEqual(['digger'])
})

test('an idle subagent stays listed while its background command runs, and drops out once all its work is done', () => {
  const watching = listedUnder([subagent('planner', 'notes-thread', 1, { jobs: 1 })])
  expect(watching('notes-thread')).toEqual(['planner'])

  const digger = subagent('digger', 'planner', 2)
  const done = listedUnder([subagent('planner', 'notes-thread', 1, { children: [digger] }), digger])
  expect(done('notes-thread')).toEqual([])
  expect(done('planner')).toEqual([])
})
