import { llm, type UsageRecord } from '@sand/accounts/contract'
import {
  agentChange,
  agentChangeWire,
  agentChildren,
  agentCreate,
  agentDelete,
  agentDetails,
  agentGet,
  agentList,
  agentNotify,
  agentSend,
  agentUpdate,
  agentWait,
  agents,
  helloAgents,
  RECENT_CHILDREN_LIMIT,
  type AgentNotify,
  type AgentSummary,
} from '@sand/agents/contract'
import { contextLink, type Message } from '@sand/chats/contract'
import { startSand, type Sand } from '@sand/harness'
import { backgroundJobs } from '@sand/jobs/contract'
import { ledger } from '@sand/ledger/contract'
import { modelSettings } from '@sand/model/contract'
import { turnChange, type TurnInfo } from '@sand/engine/contract'
import { afterEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from 'drydock'
import { createAgents } from '../src/agents'
import { HopGuard } from '../src/hops'

let sand: Sand | undefined
let sharedHome: string | undefined

afterEach(async () => {
  await sand?.stop()
  sand = undefined
  if (sharedHome) rmSync(sharedHome, { recursive: true, force: true })
  sharedHome = undefined
})

async function start(home?: string, replies: ({ type: 'text'; text: string } | { type: 'wait'; ms: number })[][] = [], extraPlugins: string[] = []) {
  sand = await startSand(
    [{ id: 'fake', models: ['m'], replies, api: 'anthropic', price: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 } }],
    { home, plugins: ['core/agents', ...extraPlugins] },
  )
  return sand
}

function fakeTurn(session: string, overrides: Partial<TurnInfo> = {}): TurnInfo {
  return {
    id: `turn-${session}-${Math.random().toString(36).slice(2, 8)}`,
    session,
    ordinal: 1,
    status: 'completed',
    origin: 'user',
    selection: { source: 'fake', model: 'fake/m', speed: 'normal' },
    prompt: 'hi',
    step: 1,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    started: Date.now(),
    ...overrides,
  }
}

function usageRecord(id: string, dollars: number): UsageRecord {
  return {
    id,
    source: 'fake',
    model: 'fake/m',
    billing: 'api',
    usage: { input: Math.round(dollars * 1_000_000), output: 0, cacheRead: 0, cacheWrite: 0 },
  }
}

test('creates, lists, updates, persists and cascade-deletes agents across all three roles', async () => {
  sharedHome = mkdtempSync(join(tmpdir(), 'sand-agents-'))
  const first = await start(sharedHome)

  const thread = await first.ask(agentCreate, { role: 'thread', name: 'Quick chat' })
  const bot = await first.ask(agentCreate, { role: 'bot', name: 'Apollo', group: 'ops', folders: ['folder-1'] })
  const botSub = await first.ask(agentCreate, { role: 'sub', parent: bot.id, name: 'QA' })
  const threadSub = await first.ask(agentCreate, { role: 'sub', parent: thread.id, name: 'Lookup' })

  expect(thread).toMatchObject({ role: 'thread', name: 'Quick chat', initial: 'Q', status: 'idle' })
  expect(await first.ask(agentGet, { agentId: bot.id })).toMatchObject({ role: 'bot', name: 'Apollo', group: 'ops', folders: ['folder-1'], childCount: 1 })
  expect(botSub).toMatchObject({ role: 'sub', parent: bot.id })
  expect(threadSub).toMatchObject({ role: 'sub', parent: thread.id })

  expect((await first.ask(agentList, { role: 'bot' })).map(agent => agent.id)).toEqual([bot.id])
  expect((await first.ask(agentList, { parent: bot.id })).map(agent => agent.id)).toEqual([botSub.id])
  expect((await first.ask(agentChildren, { agentId: bot.id, role: 'sub' })).map(child => child.id)).toEqual([botSub.id])
  expect(first.hello(helloAgents)?.map(agent => agent.id).sort()).toEqual([bot.id, thread.id].sort())

  const updated = await first.ask(agentUpdate, { agentId: bot.id, patch: { name: 'Lead Planner', group: null, paused: true } })
  expect(updated).toMatchObject({ name: 'Lead Planner', paused: true, hold: 'paused' })
  expect(updated.group).toBeUndefined()

  await first.stop()
  sand = undefined

  const second = await start(sharedHome)
  expect((await second.ask(agentGet, { agentId: bot.id }))?.name).toBe('Lead Planner')
  expect((await second.ask(agentGet, { agentId: bot.id }))?.childCount).toBe(1)

  const botDir = join(sharedHome, 'agents', bot.id)
  expect(existsSync(botDir)).toBe(true)
  expect(await second.ask(agentDelete, { agentId: bot.id })).toBe(true)
  expect(existsSync(botDir)).toBe(false)
  expect(await second.ask(agentGet, { agentId: bot.id })).toBeUndefined()
  expect(await second.ask(agentGet, { agentId: botSub.id })).toBeUndefined()
  expect(await second.ask(agentDelete, { agentId: bot.id })).toBe(false)
})

test('promotes roles via agentUpdate and enforces role and parent invariants', async () => {
  const { ask, sessions } = await start()

  const thread = await ask(agentCreate, { role: 'thread', name: 'Draft' })
  const promoted = await ask(agentUpdate, { agentId: thread.id, patch: { role: 'bot', group: 'work' } })
  expect(promoted).toMatchObject({ role: 'bot', group: 'work' })
  expect(sessions.open(thread.id)?.kind).toBe('agent')

  const sub = await ask(agentCreate, { role: 'sub', parent: promoted.id, name: 'Helper' })
  const secondSub = await ask(agentCreate, { role: 'sub', parent: promoted.id, name: 'Builder' })

  await expect(ask(agentCreate, { role: 'sub', name: 'Orphan' })).rejects.toThrow('requires a parent')
  await expect(ask(agentCreate, { role: 'sub', parent: 'missing-id', name: 'Lost' })).rejects.toThrow('does not exist')
  await expect(ask(agentCreate, { role: 'bot', parent: promoted.id, name: 'Nested Bot' })).rejects.toThrow('cannot have a parent')
  await expect(ask(agentCreate, { role: 'sub', parent: sub.id, name: 'Grandchild' })).rejects.toThrow('cannot own children')

  const plainThread = await ask(agentCreate, { role: 'thread', name: 'Plain' })

  await expect(ask(agentUpdate, { agentId: promoted.id, patch: { role: 'sub' } })).rejects.toThrow('cannot become a subagent')
  await expect(ask(agentUpdate, { agentId: plainThread.id, patch: { role: 'sub' } })).rejects.toThrow('requires a parent')

  const promotedSub = await ask(agentUpdate, { agentId: secondSub.id, patch: { role: 'bot' } })
  expect(promotedSub.role).toBe('bot')
  expect(promotedSub.parent).toBeUndefined()
  expect((await ask(agentGet, { agentId: promoted.id }))?.childCount).toBe(1)
})

test('partitions activeChildren and caps recentChildren at RECENT_CHILDREN_LIMIT', async () => {
  const { ask, app } = await start()

  const bot = await ask(agentCreate, { role: 'bot', name: 'Hub' })
  const c1 = await ask(agentCreate, { role: 'sub', parent: bot.id, name: 'Sub 1' })
  const c2 = await ask(agentCreate, { role: 'sub', parent: bot.id, name: 'Sub 2' })
  const c3 = await ask(agentCreate, { role: 'sub', parent: bot.id, name: 'Sub 3' })
  const c4 = await ask(agentCreate, { role: 'sub', parent: bot.id, name: 'Sub 4' })
  const c5 = await ask(agentCreate, { role: 'sub', parent: bot.id, name: 'Sub 5' })
  const c6 = await ask(agentCreate, { role: 'sub', parent: bot.id, name: 'Sub 6' })
  const c7 = await ask(agentCreate, { role: 'sub', parent: bot.id, name: 'Sub 7' })

  const base = Date.now() + 1_000
  app.emit(turnChange, fakeTurn(c1.id, { status: 'running', started: base + 10 }))
  app.emit(turnChange, fakeTurn(c2.id, { status: 'waiting', started: base + 20, waiting: { kind: 'question', call: 'c', title: 'Ask' } }))
  app.emit(turnChange, fakeTurn(c3.id, { status: 'completed', ended: base + 100 }))
  app.emit(turnChange, fakeTurn(c4.id, { status: 'completed', ended: base + 200 }))
  app.emit(turnChange, fakeTurn(c5.id, { status: 'failed', ended: base + 300 }))
  app.emit(turnChange, fakeTurn(c6.id, { status: 'completed', ended: base + 400 }))
  app.emit(turnChange, fakeTurn(c7.id, { status: 'completed', ended: base + 500 }))

  const details = await ask(agentDetails, { agentId: bot.id })
  expect(details).toBeDefined()
  expect(details!.childCount).toBe(7)
  expect(details!.activeChildren.map(child => child.id).sort()).toEqual([c1.id, c2.id].sort())
  expect(details!.recentChildren).toHaveLength(RECENT_CHILDREN_LIMIT)
  expect(details!.recentChildren.map(child => child.id)).toEqual([c7.id, c6.id, c5.id, c4.id])
})

test('enforces workplace comms discovery rules per role', async () => {
  const { ask, app } = await start()
  const service = app.get(agents)!

  const botA = await ask(agentCreate, { role: 'bot', name: 'Bot A' })
  const botB = await ask(agentCreate, { role: 'bot', name: 'Bot B' })
  const thread = await ask(agentCreate, { role: 'thread', name: 'Thread' })

  const subA = await ask(agentCreate, { role: 'sub', parent: botA.id, name: 'SubA' })
  const subB = await ask(agentCreate, { role: 'sub', parent: botB.id, name: 'SubB' })
  const subT = await ask(agentCreate, { role: 'sub', parent: thread.id, name: 'SubT' })

  const idsOf = (id: string) => service.discover(id).map(agent => agent.id).sort()

  expect(idsOf(botA.id)).toEqual([botB.id, subA.id].sort())
  expect(idsOf(botB.id)).toEqual([botA.id, subB.id].sort())
  expect(idsOf(thread.id)).toEqual([subT.id])
  expect(idsOf(subA.id)).toEqual([botA.id])
  expect(idsOf(subT.id)).toEqual([thread.id])

  expect(service.canMessage(botA.id, botB.id)).toBe(true)
  expect(service.canMessage(botB.id, botA.id)).toBe(true)
  expect(service.canMessage(botA.id, thread.id)).toBe(false)
  expect(service.canMessage(botA.id, subB.id)).toBe(false)
  expect(service.canMessage(subA.id, botA.id)).toBe(true)
  expect(service.canMessage(subA.id, botB.id)).toBe(false)
  expect(service.canMessage(thread.id, botA.id)).toBe(false)
  expect(service.canMessage(subA.id, subB.id)).toBe(false)

  const sent = await service.send(botB.id, 'ping from bot', { from: botA.id })
  expect(sent.disposition).toBe('started')
  await expect(service.send(subB.id, 'hello', { from: subA.id })).rejects.toThrow('cannot message')
  await expect(service.send(botB.id, 'hello', { from: subA.id })).rejects.toThrow('cannot message')
})

test('bots and subagents can list and message allowed targets while blocking disallowed ones', async () => {
  const { ask, askAs, sessions } = await start(undefined, [
    [{ type: 'text', text: 'Ack from peer.' }],
    [{ type: 'text', text: 'Ack from parent.' }],
  ])

  const botA = await ask(agentCreate, { role: 'bot', name: 'Bot A' })
  const botB = await ask(agentCreate, { role: 'bot', name: 'Bot B' })
  const subA = await ask(agentCreate, { role: 'sub', parent: botA.id, name: 'Sub A' })
  const subB = await ask(agentCreate, { role: 'sub', parent: botB.id, name: 'Sub B' })

  const asBotA = askAs({ device: 'sand', kind: 'agent', actor: { id: botA.id } })
  const asSubA = askAs({ device: 'sand', kind: 'agent', actor: { id: subA.id } })

  const botListed = await asBotA(agentList, {})
  expect(botListed.map(agent => agent.id)).toContain(botB.id)
  expect(botListed.map(agent => agent.id)).toContain(subA.id)

  const toPeer = await asBotA(agentSend, { agentId: botB.id, prompt: 'Coordinate on schema' })
  const peerResult = await ask(agentWait, { agentId: botB.id, turn: toPeer.turn })
  expect(peerResult.reply).toBe('Ack from peer.')

  const toParent = await asSubA(agentSend, { agentId: botA.id, prompt: 'Status update' })
  await ask(agentWait, { agentId: botA.id, turn: toParent.turn })
  const parentUserTexts = sessions
    .require(botA.id)
    .entries()
    .filter(entry => entry.type === 'message')
    .map(entry => entry.data as Message)
    .filter(message => message.role === 'user')
    .flatMap(message => message.content)
    .flatMap(block => (block.type === 'text' ? [block.text] : []))
  expect(parentUserTexts.some(text => text.includes('Status update'))).toBe(true)

  await expect(asSubA(agentSend, { agentId: subB.id, prompt: 'Cross-bot' })).rejects.toThrow('cannot message')
})

test('HopGuard rejects self-sends but allows direct and relayed replies', () => {
  const guard = new HopGuard()
  expect(() => guard.enter('a', 'a')).toThrow('cannot message itself')
  expect(guard.enter('b', 'a')).toEqual(['a', 'b'])
  expect(guard.enter('a', 'b')).toEqual(['a', 'b', 'a'])
  guard.enter('c', 'b')
  guard.enter('b', 'c')
  expect(guard.enter('a', 'b')).toEqual(['a', 'b', 'c', 'b', 'a'])
})

test('HopGuard counts every revisit until the chain is cleared', () => {
  const guard = new HopGuard(4)
  guard.enter('b', 'a')
  guard.enter('a', 'b')
  expect(guard.enter('b', 'a')).toEqual(['a', 'b', 'a', 'b'])
  expect(() => guard.enter('a', 'b')).toThrow('hop limit')
  guard.clear('b')
  expect(guard.enter('a', 'b')).toEqual(['b', 'a'])
})

test('rolls child spend into parent while preserving spentOwn and enforces budget limits', async () => {
  const { ask, sessions } = await start()

  const bot = await ask(agentCreate, { role: 'bot', name: 'Budgeted', budget: 10 })
  const worker = await ask(agentCreate, { role: 'sub', parent: bot.id, name: 'Worker' })
  const sibling = await ask(agentCreate, { role: 'sub', parent: bot.id, name: 'Sibling' })

  sessions.require(bot.id).append('usage', usageRecord('u-parent', 3))
  sessions.require(worker.id).append('usage', usageRecord('u-worker', 4))

  const afterPartial = await ask(agentGet, { agentId: bot.id })
  expect(afterPartial?.spentOwn).toBeCloseTo(3, 5)
  expect(afterPartial?.spent).toBeCloseTo(7, 5)
  expect(afterPartial?.hold).toBeUndefined()

  sessions.require(sibling.id).append('usage', usageRecord('u-sibling', 5))

  const overBudget = await ask(agentGet, { agentId: bot.id })
  const workerAfter = await ask(agentGet, { agentId: worker.id })
  expect(overBudget?.spentOwn).toBeCloseTo(3, 5)
  expect(overBudget?.spent).toBeCloseTo(12, 5)
  expect(overBudget?.hold).toBe('limit')
  expect(overBudget?.limit).toBeDefined()
  expect(workerAfter?.hold).toBe('limit')

  await expect(ask(agentSend, { agentId: bot.id, prompt: 'continue' })).rejects.toThrow()
  await expect(ask(agentSend, { agentId: worker.id, prompt: 'continue' })).rejects.toThrow()
})

test('an unnamed subagent keeps the first turn label across follow-ups', async () => {
  const replies = ['On it.', 'Done.'].map(text => [{ type: 'text' as const, text }])
  const { ask, sessions } = await start(undefined, replies)
  const lead = await ask(agentCreate, { role: 'bot', name: 'Lead' })
  const { id } = await ask(agentCreate, { role: 'sub', parent: lead.id })
  const first = await ask(agentSend, { agentId: id, label: 'Build review', prompt: 'Check the build' })
  await ask(agentWait, { agentId: id, turn: first.turn })
  const next = await ask(agentSend, { agentId: id, label: 'Follow-up', prompt: 'Any problems?' })
  await ask(agentWait, { agentId: id, turn: next.turn })
  expect(await ask(agentGet, { agentId: id })).toMatchObject({ name: 'Build review', initial: 'B' })
  expect(sessions.require(id).title).toBe('Build review')
})

test('signs settled agent-to-agent messages with sender context while leaving user messages plain', async () => {
  const replies = ['On it.', 'Done.', 'Sent.'].map(text => [{ type: 'text' as const, text }])
  const { ask, askAs, sessions } = await start(undefined, replies)

  const lead = await ask(agentCreate, { role: 'bot', name: 'Apollo' })
  const worker = await ask(agentCreate, { role: 'sub', parent: lead.id, name: 'QA' })

  const asLead = askAs({ device: 'sand', kind: 'agent', actor: { id: lead.id } })
  const relayed = await asLead(agentSend, { agentId: worker.id, prompt: 'Check the build' })
  await ask(agentWait, { agentId: worker.id, turn: relayed.turn })

  const direct = await ask(agentSend, { agentId: worker.id, prompt: 'Status?' })
  await ask(agentWait, { agentId: worker.id, turn: direct.turn })

  const outside = askAs({ device: 'worker', kind: 'agent' })
  const sent = await outside(agentSend, { agentId: worker.id, prompt: 'Share the report' })
  await ask(agentWait, { agentId: worker.id, turn: sent.turn })

  const entries = sessions.require(worker.id).entries()
  expect(entries.flatMap(entry => entry.promptOrigin ?? [])).toEqual(['agent', 'user', 'mcp'])
  const userMessages = entries
    .filter(entry => entry.type === 'message')
    .map(entry => entry.data as Message)
    .filter(message => message.role === 'user')

  expect(userMessages).toHaveLength(3)

  const [fromLead, fromUser] = userMessages
  const contextBlock = fromLead!.content.find(block => block.type === 'context')
  expect(contextBlock).toBeDefined()
  const sender = contextBlock?.type === 'context' ? contextBlock.records.find(record => record.data.sent === true) : undefined
  expect(sender).toMatchObject({ v: 1, kind: 'thread', label: 'Apollo', data: { id: lead.id, sent: true } })
  const textBlock = fromLead!.content.find(block => block.type === 'text')
  expect(textBlock?.type === 'text' ? textBlock.text : '').toBe(`${contextLink(sender!)} Check the build`)

  expect(fromUser!.content.some(block => block.type === 'context')).toBe(false)
  expect(fromUser!.content).toEqual([{ type: 'text', text: 'Status?' }])
})

test('active children stay on the first page and in hello while history is paged separately', async () => {
  const { ask, app, hello } = await start()
  const parent = await ask(agentCreate, { role: 'bot', name: 'Studio' })
  const input = { role: 'sub', parent: parent.id } as const
  const worker = await ask(agentCreate, { ...input, name: 'Build' })
  const waiting = await ask(agentCreate, { ...input, name: 'Review' })
  const past = []
  for (let index = 0; index < 6; index++) past.push(await ask(agentCreate, { ...input, name: 'Task ' + index }))
  app.emit(turnChange, fakeTurn(worker.id, { status: 'running', ended: undefined }))
  app.emit(turnChange, fakeTurn(waiting.id, { status: 'waiting', ended: undefined }))
  const greeting = hello(helloAgents)
  expect(greeting?.map(agent => agent.id).sort()).toEqual([parent.id, worker.id, waiting.id].sort())
  const query = { agentId: parent.id, limit: 3 }
  const first = await ask(agentChildren, query)
  expect(first.slice(0, 2).map(agent => agent.id).sort()).toEqual([worker.id, waiting.id].sort())
  expect(first).toHaveLength(5)
  const second = await ask(agentChildren, { ...query, cursor: first.at(-1)!.id })
  expect([...first.slice(2), ...second].map(agent => agent.id).sort()).toEqual(past.map(agent => agent.id).sort())
  const historical = second.at(-1)!.id
  app.emit(turnChange, fakeTurn(historical, { status: 'failed', ended: 1 }))
  expect(await ask(agentGet, { agentId: historical })).toMatchObject({ role: 'sub', status: 'failed' })
  expect(hello(helloAgents)).toBe(greeting)
  app.emit(turnChange, fakeTurn(worker.id))
  expect(hello(helloAgents)?.map(agent => agent.id).sort()).toEqual([parent.id, waiting.id].sort())
})

test('rolls active and waiting descendants into parent summaries and emits agentChangeWire up the ancestor chain', async () => {
  const { ask, app, hear } = await start()

  const bot = await ask(agentCreate, { role: 'bot', name: 'App' })
  const jsVm = await ask(agentCreate, { role: 'sub', parent: bot.id, name: 'js-vm' })
  const jsUnicode = await ask(agentCreate, { role: 'sub', parent: bot.id, name: 'js-unicode' })

  const broadcasts: AgentSummary[] = []
  hear(agentChangeWire, summary => broadcasts.push(summary))

  app.emit(turnChange, fakeTurn(jsVm.id, { status: 'running', started: 10_000, ended: undefined }))
  app.emit(
    turnChange,
    fakeTurn(jsUnicode.id, {
      status: 'waiting',
      started: 12_000,
      ended: undefined,
      waiting: { kind: 'permission', call: 'c1', title: 'Allow write' },
    }),
  )

  const botActive = await ask(agentGet, { agentId: bot.id })
  expect(botActive?.activeDescendants).toBe(2)
  expect(botActive?.waitingDescendants).toBe(1)
  expect(botActive?.busySince).toBe(10_000)
  expect(botActive?.activeChildren.find(child => child.id === jsUnicode.id)?.busySince).toBe(12_000)
  expect(botActive?.activeChildren.map(child => child.id).sort()).toEqual([jsVm.id, jsUnicode.id].sort())

  const listedChildren = await ask(agentChildren, { agentId: bot.id })
  expect(listedChildren.find(child => child.id === jsVm.id)?.status).toBe('working')
  expect(listedChildren.find(child => child.id === jsUnicode.id)?.waiting).toBe('permission')

  expect(
    broadcasts.some(
      item =>
        item.id === bot.id &&
        item.activeDescendants === 2 &&
        item.waitingDescendants === 1 &&
        item.busySince === 10_000 &&
        item.activeChildren.length === 2,
    ),
  ).toBe(true)

  broadcasts.length = 0
  app.emit(turnChange, fakeTurn(jsVm.id, { status: 'completed', ended: Date.now() }))

  const botOneLeft = await ask(agentGet, { agentId: bot.id })
  expect(botOneLeft?.activeDescendants).toBe(1)
  expect(botOneLeft?.waitingDescendants).toBe(1)
  expect(botOneLeft?.busySince).toBe(12_000)
  expect(broadcasts.some(item => item.id === bot.id && item.activeDescendants === 1 && item.busySince === 12_000)).toBe(true)

  broadcasts.length = 0
  app.emit(turnChange, fakeTurn(jsUnicode.id, { status: 'completed', ended: Date.now() }))

  const botIdle = await ask(agentGet, { agentId: bot.id })
  expect(botIdle?.activeChildren).toEqual([])
  expect(botIdle?.activeDescendants).toBeUndefined()
  expect(botIdle?.waitingDescendants).toBeUndefined()
  expect(botIdle?.busySince).toBeUndefined()
  expect(
    broadcasts.some(
      item =>
        item.id === bot.id &&
        item.activeChildren.length === 0 &&
        item.activeDescendants === undefined &&
        item.busySince === undefined,
    ),
  ).toBe(true)
})

test('promotes unadopted quick and plain thread sessions to bot via agentUpdate', async () => {
  const { ask, sessions } = await start()

  const quickBot = sessions.quick()
  sessions.rename(quickBot.id, 'Quick helper')
  const promotedQuickBot = await ask(agentUpdate, { agentId: quickBot.id, patch: { role: 'bot' } })
  expect(promotedQuickBot).toMatchObject({ id: quickBot.id, role: 'bot', name: 'Quick helper', cwd: quickBot.cwd })
  expect(sessions.open(quickBot.id)?.kind).toBe('agent')
  expect((await ask(agentGet, { agentId: quickBot.id }))?.role).toBe('bot')

  const plainBot = sessions.thread(tmpdir())
  sessions.rename(plainBot.id, 'Plain bot')
  const promotedPlainBot = await ask(agentUpdate, { agentId: plainBot.id, patch: { role: 'bot' } })
  expect(promotedPlainBot).toMatchObject({ id: plainBot.id, role: 'bot', name: 'Plain bot', cwd: plainBot.cwd })
  expect(sessions.open(plainBot.id)?.kind).toBe('agent')

  const rejected = sessions.quick()
  await expect(ask(agentUpdate, { agentId: rejected.id, patch: { role: 'sub' } })).rejects.toThrow('requires a parent')
  expect(await ask(agentGet, { agentId: rejected.id })).toBeUndefined()
  expect(sessions.open(rejected.id)?.kind).toBe('quick')
})

test('rolls up thread-backed subagent turns into parent activeSubagents and emits updates on start and end', async () => {
  const { ask, app, hear, sessions } = await start()

  const bot = await ask(agentCreate, { role: 'bot', name: 'Harbor' })
  const subSession = sessions.agent({ parent: bot.id, cwd: tmpdir(), project: null, title: 'Tide lookup' })

  const broadcasts: AgentSummary[] = []
  hear(agentChangeWire, summary => broadcasts.push(summary))

  app.emit(turnChange, fakeTurn(subSession.id, { status: 'running', started: 15_000, ended: undefined }))

  const active = await ask(agentGet, { agentId: bot.id })
  expect(active?.activeSubagents).toBe(1)
  expect(active?.activeDescendants).toBe(1)
  expect(active?.busySince).toBe(15_000)
  expect(
    broadcasts.some(item => item.id === bot.id && item.activeSubagents === 1 && item.activeDescendants === 1 && item.busySince === 15_000),
  ).toBe(true)

  broadcasts.length = 0
  app.emit(turnChange, fakeTurn(subSession.id, { status: 'completed', ended: 18_000 }))

  const idle = await ask(agentGet, { agentId: bot.id })
  expect(idle?.activeSubagents).toBeUndefined()
  expect(idle?.activeDescendants).toBeUndefined()
  expect(idle?.busySince).toBeUndefined()
  expect(
    broadcasts.some(item => item.id === bot.id && item.activeSubagents === undefined && item.activeDescendants === undefined && item.busySince === undefined),
  ).toBe(true)
})

test('rolls up mixed hierarchy of subagents, thread-backed subagents, and background jobs with earliest busySince', async () => {
  const { ask, app, sessions } = await start(undefined, [], ['agent/jobs'])
  const jobs = app.get(backgroundJobs)!

  const bot = await ask(agentCreate, { role: 'bot', name: 'Shipyard' })
  const subAgent = await ask(agentCreate, { role: 'sub', parent: bot.id, name: 'Rivet check' })
  const threadSub = sessions.agent({ parent: bot.id, cwd: tmpdir(), project: null, title: 'Paint check' })

  const startHeldJob = (parentId: string, started: number, label: string) =>
    jobs.start({
      parent: sessions.require(parentId),
      label,
      command: 'sleep 60',
      cwd: tmpdir(),
      started,
      work: () => new Promise<string>(() => {}),
      outlives: () => false,
      read: () => '',
      output: () => '',
    })

  app.emit(turnChange, fakeTurn(subAgent.id, { status: 'running', started: 22_000, ended: undefined }))
  app.emit(turnChange, fakeTurn(threadSub.id, { status: 'running', started: 18_000, ended: undefined }))

  startHeldJob(bot.id, 25_000, 'Build')
  startHeldJob(threadSub.id, 12_000, 'Lint')

  const botSummary = await ask(agentGet, { agentId: bot.id })
  expect(botSummary?.activeSubagents).toBe(2)
  expect(botSummary?.activeDescendants).toBe(2)
  expect(botSummary?.activeJobs).toBe(2)
  expect(botSummary?.busySince).toBe(12_000)

  jobs.stopAll(bot.id)
  jobs.stopAll(threadSub.id)
  await Bun.sleep(10)

  const afterJobs = await ask(agentGet, { agentId: bot.id })
  expect(afterJobs?.activeJobs).toBeUndefined()
  expect(afterJobs?.activeSubagents).toBe(2)
  expect(afterJobs?.busySince).toBe(18_000)
})

test('tracks a direct background job on an otherwise idle agent and clears it when the job ends', async () => {
  const { ask, app, hear, sessions } = await start(undefined, [], ['agent/jobs'])
  const jobs = app.get(backgroundJobs)!

  const bot = await ask(agentCreate, { role: 'bot', name: 'Dockhand' })
  const broadcasts: AgentSummary[] = []
  hear(agentChangeWire, summary => broadcasts.push(summary))

  jobs.start({
    parent: sessions.require(bot.id),
    label: 'Watch logs',
    command: 'tail -f app.log',
    cwd: tmpdir(),
    started: 30_000,
    work: () => new Promise<string>(() => {}),
    outlives: () => false,
    read: () => '',
    output: () => '',
  })

  const busy = await ask(agentGet, { agentId: bot.id })
  expect(busy?.status).toBe('idle')
  expect(busy?.activeJobs).toBe(1)
  expect(busy?.activeDescendants).toBeUndefined()
  expect(busy?.busySince).toBe(30_000)
  expect(broadcasts.some(item => item.id === bot.id && item.activeJobs === 1 && item.busySince === 30_000)).toBe(true)

  broadcasts.length = 0
  jobs.stopAll(bot.id)
  await Bun.sleep(10)

  const idle = await ask(agentGet, { agentId: bot.id })
  expect(idle?.activeJobs).toBeUndefined()
  expect(idle?.busySince).toBeUndefined()
  expect(broadcasts.some(item => item.id === bot.id && item.activeJobs === undefined && item.busySince === undefined)).toBe(true)
})

test('emits agentNotify with deduplicated targets on agentSend when notify is provided', async () => {
  const { ask, app } = await start(undefined, [[{ type: 'text', text: 'first' }], [{ type: 'text', text: 'second' }]])
  const notifications: AgentNotify[] = []
  app.on(agentNotify, registration => {
    notifications.push(registration)
  })

  const worker = await ask(agentCreate, { role: 'bot', name: 'Worker' })

  const withNotify = await ask(agentSend, {
    agentId: worker.id,
    prompt: 'do task',
    clientRequestId: 'req-1',
    notify: ['a', 'b', 'a'],
  })
  await ask(agentWait, { agentId: worker.id, turn: withNotify.turn })

  expect(notifications).toEqual([
    {
      requestId: 'req-1',
      thread: worker.id,
      targets: ['a', 'b'],
      turn: withNotify.turn,
    },
  ])

  const withoutNotify = await ask(agentSend, { agentId: worker.id, prompt: 'quiet task' })
  await ask(agentWait, { agentId: worker.id, turn: withoutNotify.turn })
  expect(notifications).toHaveLength(1)
})

test('agentWait honors optional timeoutMs and waits indefinitely when omitted', async () => {
  const { ask } = await start(undefined, [[{ type: 'wait', ms: 120 }, { type: 'text', text: 'finished late' }]])

  const worker = await ask(agentCreate, { role: 'thread', name: 'Slow', model: 'fake/m' })
  await ask(agentSend, { agentId: worker.id, prompt: 'take a moment' })

  const timedOut = await ask(agentWait, { agentId: worker.id, timeoutMs: 25 })
  expect(timedOut).toEqual({ agentId: worker.id, status: 'working' })

  const settled = await ask(agentWait, { agentId: worker.id })
  expect(settled).toEqual({ agentId: worker.id, status: 'idle', reply: 'finished late' })
})

test('modelSettings is the single source of truth for agent model, effort and speed', async () => {
  sand = await startSand(
    [
      {
        id: 'fake',
        models: ['m', 'm2'],
        replies: [[{ type: 'wait', ms: 120 }, { type: 'text', text: 'done' }]],
        api: 'anthropic',
        price: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
    { plugins: ['core/agents'] },
  )
  const { app, ask, hear, sessions } = sand
  const registry = app.get(agents)!
  const models = app.get(modelSettings)!

  const bot = await ask(agentCreate, { role: 'bot', name: 'Navigator', model: 'fake/m', effort: 'high', speed: 'fast' })
  const session = sessions.require(bot.id)
  expect(bot).toMatchObject({ model: 'fake/m', effort: 'high', speed: 'fast' })
  expect(models.state(session).current.chosen).toEqual({ model: 'fake/m', effort: 'high', speed: 'fast' })

  const events: AgentSummary[] = []
  const wireEvents: AgentSummary[] = []
  app.on(agentChange, summary => {
    events.push(summary)
  })
  hear(agentChangeWire, summary => wireEvents.push(summary))

  models.change(session, { model: 'fake/m2', effort: 'low', speed: 'normal' })
  expect(registry.get(bot.id)).toMatchObject({ model: 'fake/m2', effort: 'low', speed: 'normal' })
  expect(events.at(-1)).toMatchObject({ id: bot.id, model: 'fake/m2', effort: 'low', speed: 'normal' })
  expect(wireEvents.at(-1)).toMatchObject({ id: bot.id, model: 'fake/m2', effort: 'low', speed: 'normal' })

  models.change(session, { model: null, effort: null, speed: null })
  expect(registry.get(bot.id)).toMatchObject({ model: null, effort: null, speed: null })
  expect(events.at(-1)).toMatchObject({ id: bot.id, model: null, effort: null, speed: null })

  const updated = registry.update(bot.id, { model: 'fake/m', effort: 'medium', speed: 'fast' })
  expect(updated).toMatchObject({ model: 'fake/m', effort: 'medium', speed: 'fast' })
  expect(models.state(session).current.chosen).toEqual({ model: 'fake/m', effort: 'medium', speed: 'fast' })

  events.length = 0
  const sent = await ask(agentSend, { agentId: bot.id, prompt: 'work' })
  models.change(session, { model: 'fake/m2', effort: 'high', speed: 'normal' })
  expect(registry.get(bot.id)).toMatchObject({ model: 'fake/m2', effort: 'high', speed: 'normal' })
  expect(events.some(item => item.id === bot.id && item.model === 'fake/m2' && item.effort === 'high' && item.speed === 'normal')).toBe(true)

  await ask(agentWait, { agentId: bot.id, turn: sent.turn })
  expect(models.state(session).current.chosen).toEqual({ model: 'fake/m2', effort: 'high', speed: 'normal' })
  expect(registry.get(bot.id)).toMatchObject({ model: 'fake/m2', effort: 'high', speed: 'normal' })
})

test('migrates legacy model, effort and speed columns into modelSettings once on startup without overwriting existing session settings', async () => {
  sharedHome = mkdtempSync(join(tmpdir(), 'sand-agents-legacy-'))
  const first = await start(sharedHome)
  const migratedBot = await first.ask(agentCreate, { role: 'bot', name: 'Migrated' })
  const keptBot = await first.ask(agentCreate, { role: 'bot', name: 'Kept' })
  const models = first.app.get(modelSettings)!
  models.change(first.sessions.require(keptBot.id), { model: 'fake/m', effort: 'low', speed: 'normal' })

  const { db } = first.app.get(ledger)!
  db.run('alter table agents add column model text')
  db.run('alter table agents add column effort text')
  db.run('alter table agents add column speed text')
  db.query('update agents set model = $model, effort = $effort, speed = $speed where id = $id').run({
    id: migratedBot.id,
    model: 'fake/m',
    effort: 'high',
    speed: 'fast',
  })
  db.query('update agents set model = $model, effort = $effort, speed = $speed where id = $id').run({
    id: keptBot.id,
    model: 'fake/legacy',
    effort: 'high',
    speed: 'fast',
  })

  await first.stop()
  sand = undefined

  const second = await start(sharedHome)
  const secondModels = second.app.get(modelSettings)!
  expect(await second.ask(agentGet, { agentId: migratedBot.id })).toMatchObject({ model: 'fake/m', effort: 'high', speed: 'fast' })
  expect(secondModels.state(second.sessions.require(migratedBot.id)).current.chosen).toEqual({ model: 'fake/m', effort: 'high', speed: 'fast' })

  expect(await second.ask(agentGet, { agentId: keptBot.id })).toMatchObject({ model: 'fake/m', effort: 'low', speed: 'normal' })
  expect(secondModels.state(second.sessions.require(keptBot.id)).current.chosen).toEqual({ model: 'fake/m', effort: 'low', speed: 'normal' })

  const remaining = second.app
    .get(ledger)!
    .db.query<{ id: string }, []>('select id from agents where model is not null or effort is not null or speed is not null')
    .all()
  expect(remaining).toEqual([])
})

test('agents have no default turn or token caps, exclude cacheRead from opt-in caps, and allow disabling global caps with zero', async () => {
  const { ask, sessions } = await start()
  const bot = await ask(agentCreate, { role: 'bot', name: 'Uncapped' })

  sessions.require(bot.id).append('usage', {
    id: 'u-huge',
    source: 'fake',
    model: 'fake/m',
    billing: 'api',
    usage: { input: 200_000_000, output: 0, cacheRead: 500_000_000, cacheWrite: 0 },
  })
  expect((await ask(agentGet, { agentId: bot.id }))?.hold).toBeUndefined()

  await ask(agentUpdate, { agentId: bot.id, patch: { tokensPerHour: 250_000_000 } })
  expect((await ask(agentGet, { agentId: bot.id }))?.hold).toBeUndefined()

  sessions.require(bot.id).append('usage', {
    id: 'u-over',
    source: 'fake',
    model: 'fake/m',
    billing: 'api',
    usage: { input: 60_000_000, output: 0, cacheRead: 0, cacheWrite: 0 },
  })
  expect((await ask(agentGet, { agentId: bot.id }))?.limit).toMatchObject({ kind: 'tokensPerHour', stops: true })

  await ask(agentUpdate, { agentId: bot.id, patch: { tokensPerHour: null } })
  expect((await ask(agentGet, { agentId: bot.id }))?.hold).toBeUndefined()

  await sand?.stop()
  sand = await startSand(
    [{ id: 'fake', models: ['m'], replies: [], api: 'anthropic', price: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 } }],
    { plugins: ['core/agents'], options: { agents: { tokens_per_hour: 1_000, turns_per_hour: 0 } } },
  )

  const capped = await sand.ask(agentCreate, { role: 'bot', name: 'GlobalCap' })
  sand.sessions.require(capped.id).append('usage', {
    id: 'u-global',
    source: 'fake',
    model: 'fake/m',
    billing: 'api',
    usage: { input: 1_500, output: 0, cacheRead: 0, cacheWrite: 0 },
  })
  expect((await sand.ask(agentGet, { agentId: capped.id }))?.limit).toMatchObject({ kind: 'tokensPerHour', stops: true })

  await sand.ask(agentUpdate, { agentId: capped.id, patch: { tokensPerHour: 0 } })
  expect((await sand.ask(agentGet, { agentId: capped.id }))?.hold).toBeUndefined()
})

test('usage in one child cascades inherited root cap and budget limits to sibling descendants', async () => {
  const { ask, sessions } = await start()
  const root = await ask(agentCreate, { role: 'bot', name: 'Root', tokensPerHour: 1_000 })
  const workerA = await ask(agentCreate, { role: 'sub', parent: root.id, name: 'Worker A' })
  const workerB = await ask(agentCreate, { role: 'sub', parent: root.id, name: 'Worker B' })

  sessions.require(workerA.id).append('usage', {
    id: 'u-under',
    source: 'fake',
    model: 'fake/m',
    billing: 'api',
    usage: { input: 600, output: 0, cacheRead: 0, cacheWrite: 0 },
  })
  expect((await ask(agentGet, { agentId: root.id }))?.hold).toBeUndefined()
  expect((await ask(agentGet, { agentId: workerB.id }))?.hold).toBeUndefined()

  sessions.require(workerA.id).append('usage', {
    id: 'u-over',
    source: 'fake',
    model: 'fake/m',
    billing: 'api',
    usage: { input: 500, output: 0, cacheRead: 0, cacheWrite: 0 },
  })
  expect((await ask(agentGet, { agentId: root.id }))?.limit).toMatchObject({ kind: 'tokensPerHour', stops: true })
  expect((await ask(agentGet, { agentId: workerB.id }))?.limit).toMatchObject({ kind: 'tokensPerHour', stops: true })
})


test('internal entries preserve the roster and 15 simultaneous child steps publish one final parent', async () => {
  const { app, sessions } = await start()
  const service = app.get(agents)!
  const parent = service.create({ role: 'bot', name: 'Project' })
  const children = Array.from({ length: 15 }, (_, i) => service.create({ role: 'sub', parent: parent.id, name: 'Helper ' + i }))
  const turns = children.map(child => fakeTurn(child.id, { status: 'running' }))
  for (const turn of turns) app.emit(turnChange, turn)
  const before = service.list()
  const seen: AgentSummary[] = []
  app.on(agentChange, summary => { seen.push(summary) })
  for (const turn of turns) {
    sessions.require(turn.session).append('message', { role: 'toolResult', content: [] })
    app.emit(turnChange, { ...turn, step: 2 })
  }
  await Promise.resolve()
  expect(service.list()).toBe(before)
  expect(seen).toEqual([])
  for (const turn of turns) {
    const chat = sessions.require(turn.session)
    chat.append('message', { role: 'toolResult', content: [] })
    chat.append('usage', usageRecord(turn.id, 1))
    app.emit(turnChange, { ...turn, step: 3 })
  }
  await Promise.resolve()
  const parents = seen.filter(summary => summary.id === parent.id)
  expect(parents).toHaveLength(1)
  expect(parents[0]?.spent).toBe(15)
  expect(parents[0]?.activeChildren.every(child => child.spent === 1)).toBe(true)
})

test('a queued parent includes a later nested turn under a sibling in the same flush', async () => {
  const { app, sessions, turns, home } = await start(undefined, [[{ type: 'wait', ms: 1000 }, { type: 'text', text: 'Done' }]])
  const service = app.get(agents)!
  const parent = service.create({ role: 'bot', name: 'Library' })
  const first = service.create({ role: 'sub', parent: parent.id, name: 'Reader' })
  const second = service.create({ role: 'sub', parent: parent.id, name: 'Writer' })
  const nested = sessions.agent({ parent: second.id, cwd: home, title: 'Index' })
  await turns.send(nested, { prompt: 'Index', clientRequestId: 'index' })
  const active = turns.current(nested)!
  app.emit(turnChange, { ...active, status: 'completed', ended: Date.now() })
  expect(service.get(parent.id)?.activeChildren).toEqual([])
  const seen: AgentSummary[] = []
  app.on(agentChange, summary => { if (summary.id === parent.id) seen.push(summary) })
  service.update(first.id, { name: 'Editor' })
  app.emit(turnChange, active)
  const actual = service.list()
  expect(seen).toHaveLength(1)
  expect(seen[0]?.activeChildren.map(child => child.id)).toEqual([second.id])
  const scope = createApp()
  try {
    const rebuilt = await createAgents(scope, { ledger: app.get(ledger)!, root: join(home, 'agents'), llm: app.get(llm)!, models: app.get(modelSettings)!, sessions, turns })
    expect(JSON.stringify(actual)).toBe(JSON.stringify(rebuilt.list()))
  } finally {
    await scope.dispose()
    turns.interrupt(nested, active.id)
  }
})

test('live projections match fresh ledger rebuilds across turns, nested usage, jobs, promotion and deletion', async () => {
  const { app, sessions, turns, home } = await start(undefined, [[{ type: 'wait', ms: 400 }, { type: 'text', text: 'Report ready' }]], ['agent/jobs'])
  const service = app.get(agents)!
  const jobs = app.get(backgroundJobs)!
  const compare = async () => {
    const scope = createApp()
    try {
      scope.provide(backgroundJobs, jobs)
      const rebuilt = await createAgents(scope, { ledger: app.get(ledger)!, root: join(home, 'agents'), llm: app.get(llm)!, models: app.get(modelSettings)!, sessions, turns })
      expect(JSON.stringify(service.list())).toBe(JSON.stringify(rebuilt.list()))
    } finally {
      await scope.dispose()
    }
  }
  const parent = service.create({ role: 'bot', name: 'Library', tokensPerHour: 2_000_000 })
  const child = service.create({ role: 'sub', parent: parent.id, name: 'Reader', model: 'fake/m' })
  const chat = sessions.require(child.id)
  const nested = sessions.agent({ parent: child.id, cwd: home, title: 'Index' })
  await compare()
  service.update(child.id, { name: 'Editor', group: 'Reports' })
  chat.append('usage', usageRecord('direct', 0.75))
  nested.append('usage', usageRecord('nested', 1.25))
  await compare()
  service.update(parent.id, { tokensPerHour: null })
  const sent = await turns.send(chat, { prompt: 'Read', clientRequestId: 'read' })
  expect(turns.current(chat)).toBeDefined()
  await compare()
  await turns.wait(sent.turn!, 'end')
  await compare()
  jobs.start({ parent: nested, label: 'Index files', command: 'index', cwd: home, started: 100, work: () => new Promise<string>(() => {}), outlives: () => false, read: () => '', output: () => '' })
  expect(service.get(parent.id)?.activeJobs).toBe(1)
  await compare()
  service.update(child.id, { role: 'bot' })
  await compare()
  jobs.stopAll(nested.id)
  await Bun.sleep(10)
  expect(service.get(child.id)?.activeJobs).toBeUndefined()
  await compare()
  await service.remove(child.id)
  await compare()
})

test('first greeting follows the checked-out branch and includes all pages of spend after restart', async () => {
  sharedHome = mkdtempSync(join(tmpdir(), 'sand-agents-heads-'))
  const first = await start(sharedHome)
  const agent = first.agents.create({ role: 'thread', name: 'Notes', model: 'fake/m' })
  const chat = first.sessions.require(agent.id)
  const { db } = first.app.get(ledger)!
  db.transaction(() => {
    for (let i = 0; i < 520; i++) chat.append('usage', usageRecord(`record-${i}`, 1))
  })()
  const selected = chat.append('message', { role: 'assistant', content: [{ type: 'text', text: 'Selected' }] })
  chat.append('settings', { model: 'fake/other' })
  chat.append('message', { role: 'assistant', content: [{ type: 'text', text: 'Other branch' }] })
  chat.checkout(selected.id)
  await first.stop()
  const second = await start(sharedHome)
  expect(second.hello(helloAgents)).toMatchObject([{ model: 'fake/m', spent: 520, last: { text: 'Selected' } }])
  second.app.get(ledger)!.db.query('update entries set data = ? where id = ?').run(
    JSON.stringify({ role: 'assistant', content: [{ type: 'text', text: 'Edited' }] }), selected.id,
  )
  await second.stop()
  const third = await start(sharedHome)
  expect(third.hello(helloAgents)).toMatchObject([{ model: 'fake/m', spent: 520, last: { text: 'Edited' } }])
})
