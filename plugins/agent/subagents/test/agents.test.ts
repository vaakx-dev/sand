import type { Usage } from '@sand/accounts/contract'
import { agents, type Agents, type AgentSummary } from '@sand/agents/contract'
import type { Entry, Session } from '@sand/chats/contract'
import { type Conversation, turnClose, type TurnInfo, type TurnResult } from '@sand/engine/contract'
import type { Act, ToolMeta } from '@sand/tools/contract'
import { expect, test } from 'bun:test'
import type { Context } from 'drydock'
import type { AgentsContext } from '../src/context'
import { roleOf } from '../src/does'
import { createLimits } from '../src/limits'
import { CHILD_ENTRY, createMeta } from '../src/meta'
import { restrictContext } from '../src/restrict'
import { createSpendTracker } from '../src/spend'
import { createStart } from '../src/start'

function stubSession(id: string, parent: string | null = null): Session {
  const entries: Entry[] = []
  return {
    id,
    owner: 'thread',
    kind: parent ? 'agent' : 'chat',
    cwd: '/tmp/work',
    parent,
    title: id,
    project: null,
    append(type: string, data: unknown) {
      const entry = { id: `e-${entries.length + 1}`, type, data, at: Date.now() } as Entry
      entries.push(entry)
      return entry
    },
    path: () => [...entries],
    entries: () => [...entries],
  } as unknown as Session
}

function stubAgentSummary(id: string, overrides: Partial<AgentSummary> = {}): AgentSummary {
  const now = Date.now()
  return {
    id,
    role: 'bot',
    name: id,
    initial: id[0]?.toUpperCase() ?? 'A',
    color: 'sky',
    computer: 'none',
    model: null,
    effort: null,
    speed: null,
    turnsPerHour: null,
    turnsPerDay: null,
    tokensPerHour: null,
    tokensPerDay: null,
    folders: [],
    paused: false,
    budget: null,
    spent: 0,
    spentOwn: 0,
    status: 'idle',
    created: now,
    updated: now,
    talked: now,
    activeChildren: [],
    recentChildren: [],
    childCount: 0,
    ...overrides,
  }
}

test('roleOf keeps read-only find subagents locked to finder and prevents escalation to builder', () => {
  expect(roleOf(undefined, 'find', undefined)).toBe('finder')
  expect(roleOf(undefined, 'build', 'find')).toBe('finder')
  expect(roleOf('finder', 'build', 'build')).toBe('finder')
  expect(roleOf('finder', undefined, undefined)).toBe('finder')
  expect(roleOf(undefined, 'find', 'build')).toBe('finder')
  expect(roleOf(undefined, undefined, 'find')).toBe('finder')
  expect(roleOf(undefined, 'build', 'build')).toBe('builder')
  expect(roleOf(undefined, 'build', undefined)).toBe('builder')
  expect(roleOf(undefined, undefined, undefined)).toBe('builder')
})

test('restrictContext enforces finder read-only tool gating and max depth recursion guard', () => {
  const meta = createMeta()
  const limits = createLimits(meta, 2)
  let predicate: ((tool: ToolMeta, conversation: Conversation, act?: Act) => boolean) | undefined

  const ctx = {
    tools: {
      restrict: (fn: (tool: ToolMeta, conversation: Conversation, act?: Act) => boolean) => {
        predicate = fn
        return () => {}
      },
    },
    effect: (fn: () => void) => fn(),
    on: () => () => {},
  } as unknown as AgentsContext

  restrictContext(ctx, async () => new Map(), meta, 2)
  expect(predicate).toBeDefined()

  const root = stubSession('root')
  const finder = stubSession('finder-1', root.id)
  limits.give(finder, { depth: 1, role: 'finder' })

  const readTool = { name: 'read_file' } as ToolMeta
  const editTool = { name: 'edit_file' } as ToolMeta
  const agentTool = { name: 'agent' } as ToolMeta
  const historyTool = { name: 'history_read' } as ToolMeta

  expect(predicate!(readTool, finder, { effect: 'read' })).toBe(true)
  expect(predicate!(readTool, finder, { effect: 'run' })).toBe(true)
  expect(predicate!(editTool, finder, { effect: 'write' })).toBe(false)
  expect(predicate!(editTool, finder, { effect: 'delete' })).toBe(false)
  expect(predicate!(agentTool, finder, { effect: 'run' })).toBe(true)

  const deepChild = stubSession('deep-2', finder.id)
  limits.give(deepChild, { depth: 2, role: 'builder' })
  expect(predicate!(agentTool, deepChild, { effect: 'run' })).toBe(false)
  expect(predicate!(historyTool, deepChild, { effect: 'read' })).toBe(true)
})

test('createLimits enforces max depth, hop limit, and ancestor loop guard', () => {
  const meta = createMeta()
  const limits = createLimits(meta, 2)

  const root = stubSession('root')
  const child1 = stubSession('child-1', root.id)
  const attr1 = limits.attribution(root, 'sub')
  expect(attr1).toEqual({ role: 'sub', parent: 'root', ancestors: ['root'], depth: 1 })
  limits.give(child1, { depth: 1, role: 'finder' })
  limits.attachChild(child1, attr1)
  expect(child1.path().some(entry => entry.type === CHILD_ENTRY)).toBe(true)

  const child2 = stubSession('child-2', child1.id)
  const attr2 = limits.attribution(child1, 'internal')
  expect(attr2).toEqual({ role: 'internal', parent: 'child-1', ancestors: ['root', 'child-1'], depth: 2 })
  limits.give(child2, limits.child(child1, undefined, undefined))
  limits.attachChild(child2, attr2)
  expect(meta(child2)?.role).toBe('finder')

  expect(() => limits.attribution(child1, 'sub', 'root')).toThrow(/Agent loop detected/)
  expect(() => limits.attribution(child2, 'sub')).toThrow(/nest 2 levels deep/)
  expect(() => limits.child(child2, undefined, undefined)).toThrow(/nest 2 levels deep/)
})

function stubContext() {
  const services = new Map<unknown, unknown>()
  const handlers = new Map<unknown, Set<(...args: unknown[]) => void>>()
  return {
    get: (token: unknown) => services.get(token),
    provide: (token: unknown, value: unknown) => {
      services.set(token, value)
      return () => services.delete(token)
    },
    on: (token: unknown, fn: (...args: unknown[]) => void) => {
      const set = handlers.get(token) ?? new Set()
      set.add(fn)
      handlers.set(token, set)
      return () => set.delete(fn)
    },
    emit: (token: unknown, ...args: unknown[]) => {
      for (const fn of handlers.get(token) ?? []) fn(...args)
    },
  } as unknown as Context
}

test('createSpendTracker propagates child turn usage to all ancestors and enforces parent budget', () => {
  const app = stubContext()
  const meta = createMeta()
  const limits = createLimits(meta, 4)

  const parentRecord = stubAgentSummary('parent-1', { name: 'Ops', budget: 10, spent: 4 })
  const overBudgetRecord = stubAgentSummary('parent-over', { name: 'Broke', budget: 10, spent: 10 })
  const pausedRecord = stubAgentSummary('parent-paused', { name: 'Paused', paused: true })
  const byId = new Map([parentRecord, overBudgetRecord, pausedRecord].map(item => [item.id, item]))
  app.provide(agents, { get: (id: string) => byId.get(id) } as unknown as Agents)

  const tracker = createSpendTracker(app, meta)

  expect(() => tracker.checkBudget('parent-1')).not.toThrow()
  expect(() => tracker.checkBudget('parent-over')).toThrow(/reached its budget/)
  expect(() => tracker.checkBudget('parent-paused')).toThrow(/cannot start child agents/)

  const root = stubSession('parent-1')
  const child = stubSession('child-1', root.id)
  const grandchild = stubSession('grandchild-1', child.id)

  limits.attachChild(child, limits.attribution(root, 'internal'))
  limits.give(child, { depth: 1, role: 'builder' })
  limits.attachChild(grandchild, limits.attribution(child, 'sub'))

  const usage: Usage = { input: 100, output: 50, cacheRead: 20, cacheWrite: 10 }
  app.emit(turnClose, grandchild, { stopReason: 'end_turn', usage, text: 'done', steps: 1 } as TurnResult, {} as TurnInfo)

  expect(tracker.usageOf('child-1')).toEqual({ input: 100, output: 50, cacheRead: 20, cacheWrite: 10, turns: 1 })
  expect(tracker.usageOf('parent-1')).toEqual({ input: 100, output: 50, cacheRead: 20, cacheWrite: 10, turns: 1 })
})

test('createStart spawns both read-only subagents and internal child agents with unified attribution', async () => {
  const app = stubContext()
  const meta = createMeta()
  const limits = createLimits(meta, 4)
  const tracker = createSpendTracker(app, meta)

  const parent = stubSession('lead-1')
  const subSession = stubSession('sub-1', parent.id)
  const internalSession = stubSession('int-1', parent.id)
  const sessionsById = new Map<string, Session>([
    [parent.id, parent],
    [subSession.id, subSession],
    [internalSession.id, internalSession],
  ])

  const startedCalls: Array<{ subagent: { limits: { role?: string; depth: number } } }> = []
  const createdInternals: Array<{ role: string; parent?: string | null; name: string; folders?: string[] }> = []
  const sentInternals: Array<{ id: string; prompt: string; from?: string }> = []

  const registry = {
    get: () => undefined,
    create: (input: { role: string; parent?: string | null; name: string }) => {
      createdInternals.push(input)
      return stubAgentSummary(internalSession.id, { role: 'internal', parent: parent.id, name: input.name })
    },
    send: async (id: string, prompt: string, options?: { from?: string }) => {
      sentInternals.push({ id, prompt, from: options?.from })
      return { disposition: 'started' as const, turn: 'turn-int' }
    },
  } as unknown as Agents
  app.provide(agents, registry)

  const ctx = {
    get: (token: unknown) => (token === agents ? registry : undefined),
    sessions: { open: (id: string) => sessionsById.get(id) },
    orchestrator: {
      start: async (input: { subagent: { limits: { role?: string; depth: number } } }) => {
        startedCalls.push(input)
        return { thread: subSession.id, disposition: 'started' as const, turn: 'turn-sub' }
      },
    },
  } as unknown as AgentsContext

  const start = createStart(ctx, async () => new Map([['reader', { name: 'reader', description: 'Read-only', prompt: '', does: 'find' }]]), limits, tracker)

  await start({ parent, call: 'c1', task: 'Inspect logs', agent: 'reader', does: 'build' })
  expect(startedCalls).toHaveLength(1)
  expect(startedCalls[0]!.subagent.limits.role).toBe('finder')
  expect(meta.child(subSession)).toEqual({ role: 'sub', parent: parent.id, ancestors: [parent.id], depth: 1 })

  const internalResult = await start({ parent, call: 'c2', task: 'Draft docs', label: 'Docs', childRole: 'internal', does: 'find' })
  expect(internalResult.thread).toBe(internalSession.id)
  expect(createdInternals).toEqual([{ role: 'internal', parent: parent.id, name: 'Docs', folders: [] }])
  expect(sentInternals).toEqual([{ id: internalSession.id, prompt: 'Draft docs', from: parent.id }])
  expect(meta(internalSession)?.role).toBe('finder')
  expect(meta.child(internalSession)).toEqual({ role: 'internal', parent: parent.id, ancestors: [parent.id], depth: 1 })
})
