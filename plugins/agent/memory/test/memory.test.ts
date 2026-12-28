import { type AgentRole, type AgentSummary, agentRemove, agents, type Agents } from '@sand/agents/contract'
import { compactionFocus } from '@sand/compaction/contract'
import type { Conversation } from '@sand/engine/contract'
import { createHandlers, type Request, type WireEvent } from '@sand/host-hub/contract'
import { createLedger, ledger } from '@sand/ledger/contract'
import {
  type MemoryChange,
  memory as memoryService,
  memoryChangeWire,
  memoryDrop,
  memoryKeep,
  memoryList,
  memorySave,
} from '@sand/memory/contract'
import { promptSections } from '@sand/prompt/contract'
import { briefRevision } from '@sand/provider-threads/contract'
import { server } from '@sand/server/contract'
import { type Tool, type ToolContext, type Tools, tools } from '@sand/tools/contract'
import { Database } from 'bun:sqlite'
import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { type Context, createApp, definePlugin } from 'drydock'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import memoryPlugin from '../src/index'

interface Harness {
  app: Context
  home: string
  registry: Map<string, AgentSummary>
  changes: MemoryChange[]
  tools: Map<string, Tool>
  ask<I, O>(request: Request<I, O>, input: I): Promise<O>
  conversation(role: AgentRole, cwd?: string): Conversation
  brief(conversation: Conversation): Promise<string[]>
  revision(conversation: Conversation, turn?: string): Promise<string>
  runTool(conversation: Conversation, args: Record<string, unknown>, turn?: string): Promise<string>
  runSearch(conversation: Conversation, query: string, turn?: string): Promise<string>
  stop(): Promise<void>
}

let harness: Harness | undefined

afterEach(async () => {
  setSystemTime()
  await harness?.stop()
  harness = undefined
})

function makeAgent(id: string, role: AgentRole, cwd: string): AgentSummary {
  const now = Date.now()
  return {
    id,
    role,
    name: `${role}-${id}`,
    initial: role[0]!.toUpperCase(),
    color: 'gold',
    computer: 'own',
    folders: [cwd],
    cwd,
    paused: false,
    budget: null,
    turnsPerHour: null,
    turnsPerDay: null,
    tokensPerHour: null,
    tokensPerDay: null,
    model: null,
    effort: null,
    speed: null,
    created: now,
    updated: now,
    spent: 0,
    spentOwn: 0,
    status: 'idle',
    talked: 0,
    activeChildren: [],
    recentChildren: [],
    childCount: 0,
  }
}

function makeConversation(id: string, cwd: string): Conversation {
  return {
    id,
    cwd,
    append: () => {
      throw new Error('Not used in memory test')
    },
    path: () => [],
    entries: () => [],
  }
}

function testAgentsPlugin(registry: Map<string, AgentSummary>) {
  return definePlugin({
    name: 'test-agents',
    apply(ctx) {
      const service: Pick<Agents, 'get' | 'list' | 'remove'> = {
        get: id => registry.get(id),
        list: () => [...registry.values()],
        async remove(id) {
          const existed = registry.delete(id)
          if (existed) ctx.emit(agentRemove, id)
          return existed
        },
      }
      ctx.provide(agents, service as Agents)
    },
  })
}

async function start(): Promise<Harness> {
  const home = mkdtempSync(join(tmpdir(), 'sand-memory-test-'))
  const db = new Database(':memory:', { strict: true })
  const app = createApp()
  const registry = new Map<string, AgentSummary>()
  const wire = createHandlers()
  const changes: MemoryChange[] = []
  const registered = new Map<string, Tool>()
  let seq = 0

  app.provide(ledger, createLedger(db))
  app.provide(tools, {
    register(tool: Tool) {
      registered.set(tool.name, tool)
      return () => {
        if (registered.get(tool.name) === tool) registered.delete(tool.name)
      }
    },
  } as Tools)
  app.provide(server, {
    handle: wire.handle,
    broadcast<P>(event: WireEvent<P>, payload: P) {
      if (event.id === memoryChangeWire.id) changes.push(payload as MemoryChange)
    },
    tell() {},
    hello: () => () => {},
    route: () => () => {},
    pages: () => 0,
    ask: wire.ask,
  })
  app.plugin(testAgentsPlugin(registry))
  app.plugin(memoryPlugin)
  await app.settled()

  const writeTool = registered.get('memory_write')
  const searchTool = registered.get('memory_search')
  if (!writeTool || !searchTool) throw new Error('memory tools were not registered')

  async function invoke(tool: Tool, conversation: Conversation, args: Record<string, unknown>, turn = 't1') {
    const parsed = tool.input.parse(args)
    const controller = new AbortController()
    const context: ToolContext = {
      cwd: conversation.cwd,
      signal: controller.signal,
      messaged: controller.signal,
      conversation,
      call: { type: 'tool_call', id: 'c1', name: tool.name, input: args },
      turn,
      progress() {},
      wait: () => () => {},
    }
    const output = await tool.run(parsed, context)
    return typeof output === 'string' ? output : JSON.stringify(output)
  }

  return {
    app,
    home,
    registry,
    changes,
    tools: registered,
    ask: (request, input) => wire.ask(request, input, { device: 'page', kind: 'browser' }),
    conversation(role, cwd = home) {
      const id = `${role}-${++seq}`
      registry.set(id, makeAgent(id, role, cwd))
      return makeConversation(id, cwd)
    },
    brief: conversation => app.waterfall(promptSections, [], conversation),
    revision: (conversation, turn = 't1') => app.waterfall(briefRevision, 'base', conversation, turn),
    runTool: (conversation, args, turn) => invoke(writeTool, conversation, args, turn),
    runSearch: (conversation, query, turn) => invoke(searchTool, conversation, { query }, turn),
    async stop() {
      await app.dispose()
      db.close()
      rmSync(home, { recursive: true, force: true })
    },
  }
}

test('oversized entries report the exact excess without saving partial text', async () => {
  harness = await start()
  const bot = harness.conversation('bot')
  await expect(harness.runTool(bot, { action: 'save', kind: 'rule', topic: 'style', text: 'a'.repeat(517) })).rejects.toThrow(/517 characters.*500.*trim 17/)
  expect((await harness.ask(memoryList, { agentId: bot.id })).entries).toEqual([])
})

test('role gating gives private memory to bot agents and denies thread and sub agents', async () => {
  harness = await start()
  const bot = harness.conversation('bot')
  const otherBot = harness.conversation('bot')
  const thread = harness.conversation('thread')
  const sub = harness.conversation('sub')
  const memory = harness.app.get(memoryService)!

  await harness.ask(memorySave, { agentId: bot.id, kind: 'rule', topic: 'style', text: 'Bot private rule.' })
  await harness.ask(memorySave, { agentId: otherBot.id, kind: 'rule', topic: 'style', text: 'Other bot private rule.' })

  for (const denied of [thread, sub]) {
    await expect(harness.ask(memoryList, { agentId: denied.id })).rejects.toThrow('does not have private memory')
    await expect(harness.ask(memorySave, { agentId: denied.id, kind: 'rule', topic: 'x', text: 'Denied.' })).rejects.toThrow('does not have private memory')
    await expect(memory.drop(denied.id, 'aaaaaaaa')).rejects.toThrow('does not have private memory')
    await expect(memory.keep(denied.id, 'aaaaaaaa')).rejects.toThrow('does not have private memory')
    expect(harness.tools.get('memory_write')?.active?.(denied)).toBe(false)
    expect(harness.tools.get('memory_search')?.active?.(denied)).toBe(false)
    expect(await harness.brief(denied)).toEqual([])
    expect(await harness.revision(denied)).toBe('base')
    expect(await harness.app.waterfall(compactionFocus, [], denied)).toEqual([])
  }

  await expect(harness.ask(memoryList, { agentId: 'missing-agent' })).rejects.toThrow('No agent missing-agent')

  for (const [conversation, expected, forbidden] of [
    [bot, 'Bot private rule.', 'Other bot private rule.'],
    [otherBot, 'Other bot private rule.', 'Bot private rule.'],
  ] as const) {
    expect(harness.tools.get('memory_write')?.active?.(conversation)).toBe(true)
    expect(harness.tools.get('memory_search')?.active?.(conversation)).toBe(true)
    const sections = await harness.brief(conversation)
    expect(sections).toHaveLength(1)
    expect(sections[0]).toContain('## Your memory\n\nYours alone, across all your conversations.')
    expect(sections[0]).toContain(expected)
    expect(sections[0]).not.toContain(forbidden)
  }
})

test('memory tool supports save, search, keep, and drop actions on private entries', async () => {
  harness = await start()
  const bot = harness.conversation('bot')

  const saved = await harness.runTool(bot, { action: 'save', kind: 'observation', topic: 'builds', text: 'Cold builds take about two minutes.' })
  const listed = await harness.ask(memoryList, { agentId: bot.id })
  expect(listed.entries).toHaveLength(1)
  const entry = listed.entries[0]!
  expect(entry).toMatchObject({ kind: 'observation', topic: 'builds', text: 'Cold builds take about two minutes.', status: 'candidate' })
  expect(saved).toContain(`Saved ^${entry.id} as candidate.`)

  expect(harness.tools.get('memory_search')).toMatchObject({ effect: 'read', parallel: true })
  expect(harness.tools.get('memory_write')).toMatchObject({ effect: 'write' })

  const searched = await harness.runSearch(bot, 'cold builds')
  expect(searched).toContain(`- builds: Cold builds take about two minutes. (observation, candidate) ^${entry.id}`)

  const kept = await harness.runTool(bot, { action: 'keep', id: entry.id }, 't2')
  expect(kept).toBe(`Kept ^${entry.id}.`)
  expect((await harness.ask(memoryList, { agentId: bot.id })).entries[0]!.status).toBe('active')

  const dropped = await harness.runTool(bot, { action: 'drop', id: entry.id }, 't3')
  expect(dropped).toBe(`Dropped ^${entry.id}.`)
  expect((await harness.ask(memoryList, { agentId: bot.id })).entries).toHaveLength(0)

  const wireSaved = await harness.ask(memorySave, { agentId: bot.id, kind: 'rule', topic: 'deploy', text: 'Run migrations before restart.' })
  const wireKept = await harness.ask(memoryKeep, { agentId: bot.id, entryId: wireSaved.entry.id })
  expect(wireKept.entries[0]!.status).toBe('active')
  const wireDropped = await harness.ask(memoryDrop, { agentId: bot.id, entryId: wireSaved.entry.id })
  expect(wireDropped.entries).toHaveLength(0)
})

test('superseding decisions retires old ones, flags conflicting rules, and feeds compactionFocus', async () => {
  harness = await start()
  const bot = harness.conversation('bot')

  await harness.runTool(bot, { action: 'save', kind: 'decision', topic: 'database', text: 'Use PostgreSQL for storage.' })
  await harness.runTool(bot, { action: 'save', kind: 'decision', topic: 'database', text: 'Use SQLite for local storage.' })
  await harness.runTool(bot, { action: 'save', kind: 'rule', topic: 'deploys', text: 'Always deploy to staging first.' })
  await harness.runTool(bot, { action: 'save', kind: 'rule', topic: 'deploys', text: 'Never deploy to staging first.' })

  const { entries, health } = await harness.ask(memoryList, { agentId: bot.id })
  const decisions = entries.filter(entry => entry.kind === 'decision')
  expect(decisions).toHaveLength(1)
  expect(decisions[0]!.text).toBe('Use SQLite for local storage.')
  expect(decisions[0]!.supersedes).toBeTruthy()

  const rules = entries.filter(entry => entry.kind === 'rule')
  expect(rules).toHaveLength(2)
  const conflicting = rules.find(entry => entry.conflicts !== null)
  expect(conflicting).toMatchObject({ status: 'candidate', text: 'Never deploy to staging first.' })
  expect(health.conflicts).toBe(1)

  const focus = await harness.app.waterfall(compactionFocus, [], bot)
  expect(focus.join('\n')).toContain('Use PostgreSQL for storage.')
  expect(focus.join('\n')).toContain('Use SQLite for local storage.')
})

test('the writing turn defers its own additions but never an external edit', async () => {
  harness = await start()
  const bot = harness.conversation('bot')
  const initial = await harness.revision(bot)

  await harness.runTool(bot, { action: 'save', kind: 'rule', topic: 'self', text: 'Self saved rule.' })
  expect(await harness.revision(bot)).toBe(initial)
  const next = await harness.revision(bot, 't2')
  expect(next).not.toBe(initial)

  await harness.ask(memorySave, { agentId: bot.id, kind: 'rule', topic: 'external', text: 'External user edit.' })
  const external = await harness.revision(bot)
  expect(external).not.toBe(initial)
  expect(external).not.toBe(next)

  const updated = await harness.brief(bot)
  expect(updated[0]).toContain('Self saved rule.')
  expect(updated[0]).toContain('External user edit.')
  expect(await harness.revision(bot)).toBe(external)

  expect(harness.changes.map(change => change.origin)).toEqual(['agent', 'user'])
  expect(harness.changes[1]!.agentId).toBe(bot.id)
})

test('file trigger marks entry stale when the referenced file changes', async () => {
  harness = await start()
  const bot = harness.conversation('bot')
  const schema = join(harness.home, 'schema.sql')
  writeFileSync(schema, 'create table items (id text);')

  await harness.runTool(bot, { action: 'save', kind: 'pointer', topic: 'schema', text: 'Items table lives in schema.sql.', file: 'schema.sql' })
  expect((await harness.ask(memoryList, { agentId: bot.id })).entries[0]!.status).toBe('active')

  writeFileSync(schema, 'create table items (id text, label text);')
  const listed = await harness.ask(memoryList, { agentId: bot.id })
  expect(listed.entries[0]!.status).toBe('stale')
  expect(listed.health.stale).toBe(1)
})

test('expired ttl_days surfaces a revisit footer in the memory prompt and clears after keep', async () => {
  const base = new Date('2026-06-01T00:00:00Z').getTime()
  setSystemTime(base)
  harness = await start()
  const bot = harness.conversation('bot')

  await harness.runTool(bot, {
    action: 'save',
    kind: 'decision',
    topic: 'cache',
    text: 'Defer adding a distributed cache until traffic grows.',
    ttl_days: 7,
  })
  const entry = (await harness.ask(memoryList, { agentId: bot.id })).entries[0]!
  expect((await harness.brief(bot))[0]).not.toContain('stale or due for revisit')

  setSystemTime(base + 8 * 86_400_000)
  const staleBrief = (await harness.brief(bot))[0]
  expect(staleBrief).toContain('1 entry is stale or due for revisit')
  expect(staleBrief).toContain('keep, edit, or drop')

  await harness.runTool(bot, { action: 'keep', id: entry.id })
  expect((await harness.brief(bot))[0]).not.toContain('stale or due for revisit')
})

test('agentRemove clears stored memory and brief tracking', async () => {
  harness = await start()
  const bot = harness.conversation('bot')
  const initial = await harness.revision(bot)
  await harness.ask(memorySave, { agentId: bot.id, kind: 'rule', topic: 'cleanup', text: 'Will be forgotten.' })
  await harness.brief(bot)

  await harness.app.get(agents)!.remove(bot.id)

  harness.registry.set(bot.id, makeAgent(bot.id, 'bot', harness.home))
  const after = await harness.ask(memoryList, { agentId: bot.id })
  expect(after.entries).toEqual([])
  expect(after.etag).toBe('0')
  expect(await harness.revision(bot)).toBe(initial)
})
