import type { ToolSpec } from '@sand/accounts/contract'
import type { Entry, Session } from '@sand/chats/contract'
import { stepTools, type Conversation } from '@sand/engine/contract'
import { tools, type Act, type ToolMeta, type Tools } from '@sand/tools/contract'
import { expect, test } from 'bun:test'
import { createApp } from 'drydock'
import { createLimits } from '../src/limits'
import { createMeta } from '../src/meta'
import { restrictContext } from '../src/restrict'

function stubSession(id: string, parent: string | null = null): Session {
  const entries: Entry[] = []
  return {
    id,
    owner: 'thread',
    kind: 'agent',
    parent,
    cwd: '/tmp',
    project: null,
    title: id,
    origin: null,
    created: 0,
    updated: 0,
    talked: 0,
    seen: true,
    pinned: false,
    archived: null,
    snoozed: null,
    position: null,
    head: null,
    append(type: string, data: unknown) {
      const entry = { id: `e-${entries.length}`, parent: null, at: Date.now(), type, data } as Entry
      entries.push(entry)
      return entry
    },
    path: () => entries,
    entries: () => entries,
    at: () => undefined,
    siblings: () => [],
  } as unknown as Session
}

test('restrictContext enforces finder read-only gating, max depth recursion guard, and preserves agent tool description', async () => {
  const app = createApp()
  const meta = createMeta()
  const limits = createLimits(meta, 2, async () => new Map())
  let predicate: ((tool: ToolMeta, conversation: Conversation, act?: Act) => boolean) | undefined

  app.provide(tools, {
    restrict(fn: (tool: ToolMeta, conversation: Conversation, act?: Act) => boolean) {
      predicate = fn
      return () => {}
    },
  } as unknown as Tools)

  restrictContext(app, meta, 2)
  expect(predicate).toBeDefined()

  const root = stubSession('root')
  const finder = stubSession('finder-1', root.id)
  limits.give(finder, { depth: 1, role: 'finder' })

  const readTool = { name: 'read_file' } as ToolMeta
  const editTool = { name: 'edit_file' } as ToolMeta
  const agentTool = { name: 'agent_create' } as ToolMeta
  const agentSendTool = { name: 'agent_send' } as ToolMeta
  const historyTool = { name: 'history_read' } as ToolMeta

  expect(predicate!(readTool, finder, { effect: 'read' })).toBe(true)
  expect(predicate!(readTool, finder, { effect: 'run' })).toBe(true)
  expect(predicate!(editTool, finder, { effect: 'write' })).toBe(false)
  expect(predicate!(editTool, finder, { effect: 'delete' })).toBe(false)
  expect(predicate!(agentTool, finder, { effect: 'run' })).toBe(true)

  const deepChild = stubSession('deep-2', finder.id)
  limits.give(deepChild, { depth: 2, role: 'builder' })
  expect(predicate!(agentTool, deepChild, { effect: 'run' })).toBe(false)
  expect(predicate!(agentSendTool, deepChild, { effect: 'run' })).toBe(false)
  expect(predicate!(historyTool, deepChild, { effect: 'read' })).toBe(true)

  const specs: ToolSpec[] = [
    { name: 'agent', description: 'Live agent tool description', inputSchema: {} },
    { name: 'read_file', description: 'Read file', inputSchema: {}, deferred: { found: false } },
  ]
  const forFinder = await app.waterfall(stepTools, specs, finder)
  expect(forFinder[0]?.description).toBe('Live agent tool description')
  expect(forFinder[1]?.deferred).toEqual({ found: false })

  const allowListed = stubSession('limited-1', root.id)
  limits.give(allowListed, { depth: 1, tools: ['read_file'] })
  const forLimited = await app.waterfall(stepTools, specs, allowListed)
  expect(forLimited[0]?.description).toBe('Live agent tool description')
  expect(forLimited[1]?.deferred).toBeUndefined()
})
