import type { UsageRecord } from '@sand/accounts/contract'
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
  MAX_AGENT_HOPS,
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

test('creates, lists, updates, persists and cascade-deletes agents across all five roles', async () => {
  sharedHome = mkdtempSync(join(tmpdir(), 'sand-agents-'))
  const first = await start(sharedHome)

  const thread = await first.ask(agentCreate, { role: 'thread', name: 'Quick chat' })
  const bot = await first.ask(agentCreate, { role: 'bot', name: 'Planner', group: 'ops' })
  const project = await first.ask(agentCreate, { role: 'project', name: 'Apollo', folders: ['folder-1'] })
  const internal = await first.ask(agentCreate, { role: 'internal', parent: project.id, name: 'QA' })
  const sub = await first.ask(agentCreate, { role: 'sub', parent: thread.id, name: 'Lookup' })

  expect(thread).toMatchObject({ role: 'thread', name: 'Quick chat', initial: 'Q', status: 'idle' })
  expect(bot).toMatchObject({ role: 'bot', name: 'Planner', group: 'ops' })
  expect(await first.ask(agentGet, { agentId: project.id })).toMatchObject({ role: 'project', folders: ['folder-1'], childCount: 1 })
  expect(internal).toMatchObject({ role: 'internal', parent: project.id })
  expect(sub).toMatchObject({ role: 'sub', parent: thread.id })

  expect((await first.ask(agentList, { role: 'project' })).map(agent => agent.id)).toEqual([project.id])
  expect((await first.ask(agentList, { parent: project.id })).map(agent => agent.id)).toEqual([internal.id])
  expect((await first.ask(agentChildren, { agentId: project.id, role: 'internal' })).map(child => child.id)).toEqual([internal.id])
  expect(first.hello(helloAgents)?.length).toBe(5)

  const updated = await first.ask(agentUpdate, { agentId: bot.id, patch: { name: 'Lead Planner', group: null, paused: true } })
  expect(updated).toMatchObject({ name: 'Lead Planner', paused: true, hold: 'paused' })
  expect(updated.group).toBeUndefined()

  await first.stop()
  sand = undefined

  const second = await start(sharedHome)
  expect((await second.ask(agentGet, { agentId: bot.id }))?.name).toBe('Lead Planner')
  expect((await second.ask(agentGet, { agentId: project.id }))?.childCount).toBe(1)

  const projectDir = join(sharedHome, 'agents', project.id)
  expect(existsSync(projectDir)).toBe(true)
  expect(await second.ask(agentDelete, { agentId: project.id })).toBe(true)
  expect(existsSync(projectDir)).toBe(false)
  expect(await second.ask(agentGet, { agentId: project.id })).toBeUndefined()
  expect(await second.ask(agentGet, { agentId: internal.id })).toBeUndefined()
  expect(await second.ask(agentDelete, { agentId: project.id })).toBe(false)
})

test('promotes roles via agentUpdate and enforces role and parent invariants', async () => {
  const { ask, sessions } = await start()

  const thread = await ask(agentCreate, { role: 'thread', name: 'Draft' })
  const promoted = await ask(agentUpdate, { agentId: thread.id, patch: { role: 'project', group: 'work' } })
  expect(promoted).toMatchObject({ role: 'project', group: 'work' })
  expect(sessions.open(thread.id)?.kind).toBe('agent')

  const internal = await ask(agentCreate, { role: 'internal', parent: promoted.id, name: 'Builder' })
  const sub = await ask(agentCreate, { role: 'sub', parent: promoted.id, name: 'Helper' })

  await expect(ask(agentCreate, { role: 'internal', name: 'Orphan' })).rejects.toThrow('requires a parent')
  await expect(ask(agentCreate, { role: 'sub', parent: 'missing-id', name: 'Lost' })).rejects.toThrow('does not exist')
  await expect(ask(agentCreate, { role: 'bot', parent: promoted.id, name: 'Nested Bot' })).rejects.toThrow('cannot have a parent')
  await expect(ask(agentCreate, { role: 'sub', parent: sub.id, name: 'Grandchild' })).rejects.toThrow('cannot own children')

  const plainThread = await ask(agentCreate, { role: 'thread', name: 'Plain' })
  await expect(ask(agentCreate, { role: 'internal', parent: plainThread.id, name: 'NoInternal' })).rejects.toThrow('cannot own internal agents')

  await expect(ask(agentUpdate, { agentId: promoted.id, patch: { role: 'thread' } })).rejects.toThrow('cannot become a thread')
  await expect(ask(agentUpdate, { agentId: promoted.id, patch: { role: 'sub' } })).rejects.toThrow('cannot become a subagent')
  await expect(ask(agentUpdate, { agentId: plainThread.id, patch: { role: 'internal' } })).rejects.toThrow('requires a parent')

  const promotedInternal = await ask(agentUpdate, { agentId: internal.id, patch: { role: 'bot' } })
  expect(promotedInternal.role).toBe('bot')
  expect(promotedInternal.parent).toBeUndefined()
  expect((await ask(agentGet, { agentId: promoted.id }))?.childCount).toBe(1)
})

test('partitions activeChildren and caps recentChildren at RECENT_CHILDREN_LIMIT across sub and internal children', async () => {
  const { ask, app } = await start()

  const project = await ask(agentCreate, { role: 'project', name: 'Hub' })
  const c1 = await ask(agentCreate, { role: 'internal', parent: project.id, name: 'Int 1' })
  const c2 = await ask(agentCreate, { role: 'sub', parent: project.id, name: 'Sub 1' })
  const c3 = await ask(agentCreate, { role: 'internal', parent: project.id, name: 'Int 2' })
  const c4 = await ask(agentCreate, { role: 'sub', parent: project.id, name: 'Sub 2' })
  const c5 = await ask(agentCreate, { role: 'internal', parent: project.id, name: 'Int 3' })
  const c6 = await ask(agentCreate, { role: 'sub', parent: project.id, name: 'Sub 3' })
  const c7 = await ask(agentCreate, { role: 'internal', parent: project.id, name: 'Int 4' })

  const base = Date.now() + 1_000
  app.emit(turnChange, fakeTurn(c1.id, { status: 'running', started: base + 10 }))
  app.emit(turnChange, fakeTurn(c2.id, { status: 'waiting', started: base + 20, waiting: { kind: 'question', call: 'c', title: 'Ask' } }))
  app.emit(turnChange, fakeTurn(c3.id, { status: 'completed', ended: base + 100 }))
  app.emit(turnChange, fakeTurn(c4.id, { status: 'completed', ended: base + 200 }))
  app.emit(turnChange, fakeTurn(c5.id, { status: 'failed', ended: base + 300 }))
  app.emit(turnChange, fakeTurn(c6.id, { status: 'completed', ended: base + 400 }))
  app.emit(turnChange, fakeTurn(c7.id, { status: 'completed', ended: base + 500 }))

  const details = await ask(agentDetails, { agentId: project.id })
  expect(details).toBeDefined()
  expect(details!.childCount).toBe(7)
  expect(details!.activeChildren.map(child => child.id).sort()).toEqual([c1.id, c2.id].sort())
  expect(details!.recentChildren).toHaveLength(RECENT_CHILDREN_LIMIT)
  expect(details!.recentChildren.map(child => child.id)).toEqual([c7.id, c6.id, c5.id, c4.id])
})

test('enforces workplace comms discovery rules per role', async () => {
  const { ask, app } = await start()
  const service = app.get(agents)!

  const projectA = await ask(agentCreate, { role: 'project', name: 'Project A' })
  const projectB = await ask(agentCreate, { role: 'project', name: 'Project B' })
  const botA = await ask(agentCreate, { role: 'bot', name: 'Bot A' })
  const botB = await ask(agentCreate, { role: 'bot', name: 'Bot B' })
  const thread = await ask(agentCreate, { role: 'thread', name: 'Thread' })

  const intA1 = await ask(agentCreate, { role: 'internal', parent: projectA.id, name: 'A1' })
  const intA2 = await ask(agentCreate, { role: 'internal', parent: projectA.id, name: 'A2' })
  const intB1 = await ask(agentCreate, { role: 'internal', parent: projectB.id, name: 'B1' })
  const subA = await ask(agentCreate, { role: 'sub', parent: projectA.id, name: 'SubA' })
  const subT = await ask(agentCreate, { role: 'sub', parent: thread.id, name: 'SubT' })

  const idsOf = (id: string) => service.discover(id).map(agent => agent.id).sort()

  expect(idsOf(intA1.id)).toEqual([projectA.id, intA2.id].sort())
  expect(idsOf(projectA.id)).toEqual([projectB.id, botA.id, botB.id, intA1.id, intA2.id, subA.id].sort())
  expect(idsOf(botA.id)).toEqual([botB.id, projectA.id, projectB.id].sort())
  expect(idsOf(thread.id)).toEqual([subT.id])
  expect(idsOf(subT.id)).toEqual([thread.id])

  expect(service.canMessage(projectA.id, botA.id)).toBe(true)
  expect(service.canMessage(botA.id, projectA.id)).toBe(true)
  expect(service.canMessage(projectA.id, thread.id)).toBe(false)
  expect(service.canMessage(projectA.id, intB1.id)).toBe(false)
  expect(service.canMessage(intA1.id, botA.id)).toBe(false)
  expect(service.canMessage(subA.id, botA.id)).toBe(false)
  expect(service.canMessage(thread.id, botA.id)).toBe(false)
  expect(service.canMessage(intA1.id, intB1.id)).toBe(false)

  const sent = await service.send(botA.id, 'ping from project', { from: projectA.id })
  expect(sent.disposition).toBe('started')
  await expect(service.send(intB1.id, 'hello', { from: intA1.id })).rejects.toThrow('cannot message')
  await expect(service.send(botA.id, 'hello', { from: intA1.id })).rejects.toThrow('cannot message')
})

test('internal agents can list and message same-parent siblings and their parent', async () => {
  const { ask, askAs, sessions } = await start(undefined, [
    [{ type: 'text', text: 'Ack from sibling.' }],
    [{ type: 'text', text: 'Ack from parent.' }],
    [{ type: 'text', text: 'Ack follow-up.' }],
  ])

  const projectA = await ask(agentCreate, { role: 'project', name: 'Project A' })
  const projectB = await ask(agentCreate, { role: 'project', name: 'Project B' })
  const intA1 = await ask(agentCreate, { role: 'internal', parent: projectA.id, name: 'A1' })
  const intA2 = await ask(agentCreate, { role: 'internal', parent: projectA.id, name: 'A2' })
  const intB1 = await ask(agentCreate, { role: 'internal', parent: projectB.id, name: 'B1' })

  const asIntA1 = askAs({ device: 'sand', kind: 'agent', actor: { id: intA1.id } })

  const allListed = await asIntA1(agentList, {})
  expect(allListed.map(agent => agent.id)).toContain(intA2.id)
  expect(allListed.map(agent => agent.id)).toContain(projectA.id)

  const siblingListed = await asIntA1(agentList, { parent: projectA.id })
  expect(siblingListed.map(agent => agent.id).sort()).toEqual([intA1.id, intA2.id].sort())

  const toSibling = await asIntA1(agentSend, { agentId: intA2.id, prompt: 'Coordinate on schema' })
  const siblingResult = await ask(agentWait, { agentId: intA2.id, turn: toSibling.turn })
  expect(siblingResult.reply).toBe('Ack from sibling.')

  const toParent = await asIntA1(agentSend, { agentId: projectA.id, prompt: 'Status update' })
  await ask(agentWait, { agentId: projectA.id, turn: toParent.turn })
  const parentUserTexts = sessions
    .require(projectA.id)
    .entries()
    .filter(entry => entry.type === 'message')
    .map(entry => entry.data as Message)
    .filter(message => message.role === 'user')
    .flatMap(message => message.content)
    .flatMap(block => (block.type === 'text' ? [block.text] : []))
  expect(parentUserTexts.some(text => text.includes('Status update'))).toBe(true)

  await expect(asIntA1(agentSend, { agentId: intB1.id, prompt: 'Cross-project' })).rejects.toThrow('cannot message')
})

test('HopGuard detects cycles, enforces hop limit and clears after completion', () => {
  const guard = new HopGuard(MAX_AGENT_HOPS)

  expect(() => guard.enter('a', 'a')).toThrow('cycle')
  expect(guard.enter('b', 'a')).toEqual(['a', 'b'])
  expect(() => guard.enter('a', 'b')).toThrow('cycle')
  expect(guard.enter('c', 'b')).toEqual(['a', 'b', 'c'])
  expect(guard.enter('d', 'c')).toEqual(['a', 'b', 'c', 'd'])
  expect(guard.enter('e', 'd')).toEqual(['a', 'b', 'c', 'd', 'e'])
  expect(() => guard.enter('f', 'e')).toThrow('hop limit')

  guard.clear('e')
  expect(guard.enter('f', 'e')).toEqual(['e', 'f'])
})

test('rolls child spend into parent while preserving spentOwn and enforces budget limits', async () => {
  const { ask, sessions } = await start()

  const project = await ask(agentCreate, { role: 'project', name: 'Budgeted', budget: 10 })
  const worker = await ask(agentCreate, { role: 'internal', parent: project.id, name: 'Worker' })
  const sibling = await ask(agentCreate, { role: 'sub', parent: project.id, name: 'Sibling' })

  sessions.require(project.id).append('usage', usageRecord('u-parent', 3))
  sessions.require(worker.id).append('usage', usageRecord('u-worker', 4))

  const afterPartial = await ask(agentGet, { agentId: project.id })
  expect(afterPartial?.spentOwn).toBeCloseTo(3, 5)
  expect(afterPartial?.spent).toBeCloseTo(7, 5)
  expect(afterPartial?.hold).toBeUndefined()

  sessions.require(sibling.id).append('usage', usageRecord('u-sibling', 5))

  const overBudget = await ask(agentGet, { agentId: project.id })
  const workerAfter = await ask(agentGet, { agentId: worker.id })
  expect(overBudget?.spentOwn).toBeCloseTo(3, 5)
  expect(overBudget?.spent).toBeCloseTo(12, 5)
  expect(overBudget?.hold).toBe('limit')
  expect(overBudget?.limit).toBeDefined()
  expect(workerAfter?.hold).toBe('limit')

  await expect(ask(agentSend, { agentId: project.id, prompt: 'continue' })).rejects.toThrow()
  await expect(ask(agentSend, { agentId: worker.id, prompt: 'continue' })).rejects.toThrow()
})

test('signs settled agent-to-agent messages with sender context while leaving user messages plain', async () => {
  const { ask, askAs, sessions } = await start(undefined, [[{ type: 'text', text: 'On it.' }], [{ type: 'text', text: 'Done.' }]])

  const lead = await ask(agentCreate, { role: 'project', name: 'Apollo' })
  const worker = await ask(agentCreate, { role: 'internal', parent: lead.id, name: 'QA' })

  const asLead = askAs({ device: 'sand', kind: 'agent', actor: { id: lead.id } })
  const relayed = await asLead(agentSend, { agentId: worker.id, prompt: 'Check the build' })
  await ask(agentWait, { agentId: worker.id, turn: relayed.turn })

  const direct = await ask(agentSend, { agentId: worker.id, prompt: 'Status?' })
  await ask(agentWait, { agentId: worker.id, turn: direct.turn })

  const userMessages = sessions
    .require(worker.id)
    .entries()
    .filter(entry => entry.type === 'message')
    .map(entry => entry.data as Message)
    .filter(message => message.role === 'user')

  expect(userMessages).toHaveLength(2)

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

test('rolls active and waiting descendants into parent child summaries and emits agentChangeWire up the ancestor chain', async () => {
  const { ask, app, hear } = await start()

  const project = await ask(agentCreate, { role: 'project', name: 'App' })
  const jsEngine = await ask(agentCreate, { role: 'internal', parent: project.id, name: 'JS Engine' })
  const jsVm = await ask(agentCreate, { role: 'sub', parent: jsEngine.id, name: 'js-vm' })
  const jsUnicode = await ask(agentCreate, { role: 'sub', parent: jsEngine.id, name: 'js-unicode' })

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

  const projectActive = await ask(agentGet, { agentId: project.id })
  expect(projectActive?.activeDescendants).toBe(2)
  expect(projectActive?.waitingDescendants).toBe(1)
  expect(projectActive?.busySince).toBe(10_000)
  expect(projectActive?.activeChildren.map(child => child.id)).toEqual([jsEngine.id])
  const engineChild = projectActive?.activeChildren[0]
  expect(engineChild?.status).toBe('idle')
  expect(engineChild?.activeDescendants).toBe(2)
  expect(engineChild?.waitingDescendants).toBe(1)
  expect(engineChild?.activeDescendantList).toHaveLength(2)
  expect(engineChild?.activeDescendantList).toContainEqual({
    id: jsVm.id,
    name: 'js-vm',
    role: 'sub',
    parent: jsEngine.id,
    status: 'working',
  })
  expect(engineChild?.activeDescendantList).toContainEqual({
    id: jsUnicode.id,
    name: 'js-unicode',
    role: 'sub',
    parent: jsEngine.id,
    status: 'waiting',
    waiting: 'permission',
  })

  const listedChildren = await ask(agentChildren, { agentId: project.id })
  expect(listedChildren.find(child => child.id === jsEngine.id)?.activeDescendants).toBe(2)

  expect(broadcasts.some(item => item.id === jsEngine.id && item.busySince === 10_000)).toBe(true)
  expect(
    broadcasts.some(
      item =>
        item.id === project.id &&
        item.activeDescendants === 2 &&
        item.waitingDescendants === 1 &&
        item.busySince === 10_000 &&
        item.activeChildren[0]?.activeDescendants === 2,
    ),
  ).toBe(true)

  broadcasts.length = 0
  app.emit(turnChange, fakeTurn(jsVm.id, { status: 'completed', ended: Date.now() }))

  const projectOneLeft = await ask(agentGet, { agentId: project.id })
  expect(projectOneLeft?.activeDescendants).toBe(1)
  expect(projectOneLeft?.waitingDescendants).toBe(1)
  expect(projectOneLeft?.busySince).toBe(12_000)
  expect(broadcasts.some(item => item.id === project.id && item.activeDescendants === 1 && item.busySince === 12_000)).toBe(true)

  broadcasts.length = 0
  app.emit(turnChange, fakeTurn(jsUnicode.id, { status: 'completed', ended: Date.now() }))

  const projectIdle = await ask(agentGet, { agentId: project.id })
  expect(projectIdle?.activeChildren).toEqual([])
  expect(projectIdle?.activeDescendants).toBeUndefined()
  expect(projectIdle?.waitingDescendants).toBeUndefined()
  expect(projectIdle?.busySince).toBeUndefined()
  const recentEngine = projectIdle?.recentChildren.find(child => child.id === jsEngine.id)
  expect(recentEngine?.activeDescendants).toBeUndefined()
  expect(recentEngine?.waitingDescendants).toBeUndefined()
  expect(recentEngine?.activeDescendantList).toBeUndefined()
  expect(
    broadcasts.some(
      item =>
        item.id === project.id &&
        item.activeChildren.length === 0 &&
        item.activeDescendants === undefined &&
        item.busySince === undefined,
    ),
  ).toBe(true)
})

test('promotes unadopted quick and plain thread sessions to bot and project via agentUpdate', async () => {
  const { ask, sessions } = await start()

  const quickBot = sessions.quick()
  sessions.rename(quickBot.id, 'Quick helper')
  const promotedQuickBot = await ask(agentUpdate, { agentId: quickBot.id, patch: { role: 'bot' } })
  expect(promotedQuickBot).toMatchObject({ id: quickBot.id, role: 'bot', name: 'Quick helper', cwd: quickBot.cwd })
  expect(sessions.open(quickBot.id)?.kind).toBe('agent')
  expect((await ask(agentGet, { agentId: quickBot.id }))?.role).toBe('bot')

  const quickProject = sessions.quick()
  sessions.rename(quickProject.id, 'Quick workspace')
  const promotedQuickProject = await ask(agentUpdate, { agentId: quickProject.id, patch: { role: 'project' } })
  expect(promotedQuickProject).toMatchObject({ id: quickProject.id, role: 'project', name: 'Quick workspace', cwd: quickProject.cwd })
  expect(sessions.open(quickProject.id)?.kind).toBe('agent')

  const plainBot = sessions.thread(tmpdir())
  sessions.rename(plainBot.id, 'Plain bot')
  const promotedPlainBot = await ask(agentUpdate, { agentId: plainBot.id, patch: { role: 'bot' } })
  expect(promotedPlainBot).toMatchObject({ id: plainBot.id, role: 'bot', name: 'Plain bot', cwd: plainBot.cwd })
  expect(sessions.open(plainBot.id)?.kind).toBe('agent')

  const plainProject = sessions.thread(tmpdir())
  sessions.rename(plainProject.id, 'Plain project')
  const promotedPlainProject = await ask(agentUpdate, { agentId: plainProject.id, patch: { role: 'project' } })
  expect(promotedPlainProject).toMatchObject({ id: plainProject.id, role: 'project', name: 'Plain project', cwd: plainProject.cwd })
  expect(sessions.open(plainProject.id)?.kind).toBe('agent')

  const rejected = sessions.quick()
  await expect(ask(agentUpdate, { agentId: rejected.id, patch: { role: 'internal' } })).rejects.toThrow('requires a parent')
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
  expect(active?.activeInternal).toBeUndefined()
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

test('rolls up mixed hierarchy of internal bots, subagents, thread-backed subagents, and background jobs with earliest busySince', async () => {
  const { ask, app, sessions } = await start(undefined, [], ['agent/jobs'])
  const jobs = app.get(backgroundJobs)!

  const project = await ask(agentCreate, { role: 'project', name: 'Shipyard' })
  const internal = await ask(agentCreate, { role: 'internal', parent: project.id, name: 'Hull' })
  const subAgent = await ask(agentCreate, { role: 'sub', parent: internal.id, name: 'Rivet check' })
  const threadSub = sessions.agent({ parent: internal.id, cwd: tmpdir(), project: null, title: 'Paint check' })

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

  app.emit(turnChange, fakeTurn(internal.id, { status: 'running', started: 20_000, ended: undefined }))
  app.emit(turnChange, fakeTurn(subAgent.id, { status: 'running', started: 22_000, ended: undefined }))
  app.emit(turnChange, fakeTurn(threadSub.id, { status: 'running', started: 18_000, ended: undefined }))

  startHeldJob(project.id, 25_000, 'Build')
  startHeldJob(threadSub.id, 12_000, 'Lint')

  const projectSummary = await ask(agentGet, { agentId: project.id })
  expect(projectSummary?.activeInternal).toBe(1)
  expect(projectSummary?.activeSubagents).toBe(2)
  expect(projectSummary?.activeDescendants).toBe(3)
  expect(projectSummary?.activeJobs).toBe(2)
  expect(projectSummary?.busySince).toBe(12_000)

  const internalSummary = await ask(agentGet, { agentId: internal.id })
  expect(internalSummary?.activeInternal).toBeUndefined()
  expect(internalSummary?.activeSubagents).toBe(2)
  expect(internalSummary?.activeDescendants).toBe(2)
  expect(internalSummary?.activeJobs).toBe(1)
  expect(internalSummary?.busySince).toBe(12_000)

  jobs.stopAll(project.id)
  jobs.stopAll(threadSub.id)
  await Bun.sleep(10)

  const afterJobs = await ask(agentGet, { agentId: project.id })
  expect(afterJobs?.activeJobs).toBeUndefined()
  expect(afterJobs?.activeInternal).toBe(1)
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
  const root = await ask(agentCreate, { role: 'project', name: 'Root', tokensPerHour: 1_000 })
  const workerA = await ask(agentCreate, { role: 'internal', parent: root.id, name: 'Worker A' })
  const workerB = await ask(agentCreate, { role: 'internal', parent: root.id, name: 'Worker B' })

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

