import type { UsageRecord } from '@sand/accounts/contract'
import {
  agentChildren,
  agentCreate,
  agentDelete,
  agentGet,
  agentList,
  agentSend,
  agentUpdate,
  helloAgents,
} from '@sand/agents/contract'
import { type Session, textOf } from '@sand/chats/contract'
import { notifySend, type Push } from '@sand/devices-notify/contract'
import { folderAdd, folderList, folderUpdate, helloFolders } from '@sand/folders/contract'
import { startHost, startSand, type Sand, type TestHost } from '@sand/harness'
import { until } from '@sand/harness/until'
import { hub, request, type } from '@sand/host-hub/contract'
import { memoryList, memorySave } from '@sand/memory/contract'
import type { Reply } from '@sand/replay/contract'
import { tools } from '@sand/tools/contract'
import { afterEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

interface AnthropicBody {
  system?: unknown
  messages?: { role: string; content: { type: string; text?: string }[] }[]
  tools?: { name: string }[]
}

const botCreate = request('bot.create', {
  input: z => z.object({ name: z.string() }),
  output: type<{ id: string; name: string }>(),
  callers: 'any',
})

const contextCompact = request('context.compact', {
  input: z => z.object({ session: z.string(), owner: z.enum(['thread', 'bot', 'project']) }),
  output: type<{ before: number; after: number }>(),
  callers: 'any',
})

const DOLLARS_PER_MILLION_TOKENS = 1_000_000

let sand: Sand | undefined
let host: TestHost | undefined
const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function said(text: string): Reply {
  return [{ type: 'text', text }]
}

function callTool(name: string, input: Record<string, unknown> = {}): Reply {
  return [{ type: 'call', name, input }]
}

function usageRecord(id: string, dollars: number): UsageRecord {
  return {
    id,
    source: 'fake',
    model: 'fake/m',
    billing: 'api',
    usage: {
      input: Math.round(dollars * DOLLARS_PER_MILLION_TOKENS),
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    },
  }
}

function parseBody(raw: string): AnthropicBody {
  return JSON.parse(raw)
}

function toolNamesOf(body: AnthropicBody): string[] {
  return (body.tools ?? []).map(tool => tool.name)
}

function messageEntriesOf(session: Session) {
  return session.path().filter(entry => entry.type === 'message')
}

async function runRegisteredTool(instance: Sand, session: Session, name: string, input: Record<string, unknown>) {
  const registry = instance.app.get(tools)
  if (!registry) throw new Error('tools service did not start')
  const result = await registry.run(
    { type: 'tool_call', id: `${name}-${Bun.randomUUIDv7()}`, name, input },
    {
      cwd: session.cwd,
      signal: new AbortController().signal,
      conversation: session,
      turn: 'integration-test',
      progress() {},
      wait: () => () => {},
      messaged: new AbortController().signal,
    },
  )
  return { isError: Boolean(result.isError), text: textOf(result.content) }
}

afterEach(async () => {
  await sand?.stop()
  sand = undefined
  await host?.stop()
  host = undefined
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

test('manages unified agent roles, promotion, saved folders, persistence, and cascade deletion', async () => {
  const home = makeTempDir('sand-unified-roles-')
  const harborPath = makeTempDir('sand-folder-harbor-')
  const cedarPath = makeTempDir('sand-folder-cedar-')

  sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }], {
    home,
    plugins: ['core/folders', 'core/agents'],
  })

  const harbor = await sand.ask(folderAdd, { folder: harborPath, name: 'Harbor' })
  const cedar = await sand.ask(folderAdd, { folder: cedarPath, name: 'Cedar' })
  await sand.ask(folderUpdate, { id: harbor.id, pinned: true })

  expect(sand.hello(helloFolders)?.folders).toHaveLength(2)
  expect((await sand.ask(folderList, {})).folders.find(folder => folder.id === harbor.id)?.pinned).toBe(true)
  expect(Object.values(harbor.folders)).toEqual([resolve(harborPath)])

  const draft = await sand.ask(agentCreate, { role: 'thread', name: 'Draft Note' })
  const scratch = await sand.ask(agentCreate, { role: 'thread', name: 'Scratch Pad' })
  const lantern = await sand.ask(agentCreate, { role: 'bot', name: 'Lantern', group: 'ops', folders: [harbor.id] })
  const atlas = await sand.ask(agentCreate, { role: 'project', name: 'Atlas', folders: [harbor.id, cedar.id] })
  const qa = await sand.ask(agentCreate, { role: 'internal', parent: atlas.id, name: 'QA' })
  const lookup = await sand.ask(agentCreate, { role: 'sub', parent: scratch.id, name: 'Lookup' })

  expect(sand.hello(helloAgents)?.length).toBe(6)
  expect((await sand.ask(agentList, { role: 'project' })).map(agent => agent.id)).toEqual([atlas.id])
  expect((await sand.ask(agentChildren, { agentId: atlas.id, role: 'internal' })).map(child => child.id)).toEqual([qa.id])
  expect(await sand.ask(agentGet, { agentId: atlas.id })).toMatchObject({
    role: 'project',
    folders: [harbor.id, cedar.id],
    childCount: 1,
  })
  expect(await sand.ask(agentGet, { agentId: lantern.id })).toMatchObject({
    role: 'bot',
    group: 'ops',
    folders: [harbor.id],
  })

  const promotedBot = await sand.ask(agentUpdate, { agentId: draft.id, patch: { role: 'bot', folders: [cedar.id] } })
  expect(promotedBot).toMatchObject({ role: 'bot', folders: [cedar.id] })

  const promotedProject = await sand.ask(agentUpdate, { agentId: scratch.id, patch: { role: 'project', group: 'work' } })
  expect(promotedProject).toMatchObject({ role: 'project', group: 'work' })
  expect(sand.sessions.open(scratch.id)?.kind).toBe('project')

  const promotedInternal = await sand.ask(agentUpdate, { agentId: qa.id, patch: { role: 'bot' } })
  expect(promotedInternal.role).toBe('bot')
  expect(promotedInternal.parent).toBeUndefined()
  expect((await sand.ask(agentGet, { agentId: atlas.id }))?.childCount).toBe(0)

  const builder = await sand.ask(agentCreate, { role: 'internal', parent: atlas.id, name: 'Builder' })
  await expect(sand.ask(agentCreate, { role: 'internal', name: 'Orphan' })).rejects.toThrow('requires a parent')
  await expect(sand.ask(agentCreate, { role: 'sub', parent: lookup.id, name: 'Nested' })).rejects.toThrow('cannot own children')
  await expect(sand.ask(agentUpdate, { agentId: atlas.id, patch: { role: 'thread' } })).rejects.toThrow('cannot become a thread')

  await sand.stop()
  sand = undefined

  sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }], {
    home,
    plugins: ['core/folders', 'core/agents'],
  })

  expect((await sand.ask(folderList, {})).folders).toHaveLength(2)
  expect((await sand.ask(agentGet, { agentId: promotedBot.id }))?.role).toBe('bot')
  expect((await sand.ask(agentGet, { agentId: atlas.id }))?.childCount).toBe(1)

  const atlasDir = join(home, 'agents', atlas.id)
  expect(existsSync(atlasDir)).toBe(true)
  expect(await sand.ask(agentDelete, { agentId: atlas.id })).toBe(true)
  expect(existsSync(atlasDir)).toBe(false)
  expect(await sand.ask(agentGet, { agentId: builder.id })).toBeUndefined()
})

test('isolates private per-agent memory, rebriefs via stepPrepare on external edits, and feeds superseded decisions to compaction', async () => {
  sand = await startSand(
    [
      {
        id: 'fake',
        models: ['m'],
        api: 'anthropic',
        replies: [
          said('Bot turn one.'),
          said('Project turn one.'),
          said('Internal turn one.'),
          said('Thread turn one.'),
          said('Sub turn one.'),
          said('Bot turn two.'),
          said('Compacted summary using SQLite.'),
          said('Project turn two.'),
        ],
      },
    ],
    {
      plugins: ['core/agents', 'agent/memory'],
    },
  )

  const lantern = await sand.ask(agentCreate, { role: 'bot', name: 'Lantern', model: 'fake/m' })
  const atlas = await sand.ask(agentCreate, { role: 'project', name: 'Atlas', model: 'fake/m' })
  const qa = await sand.ask(agentCreate, { role: 'internal', parent: atlas.id, name: 'QA', model: 'fake/m' })
  const scratch = await sand.ask(agentCreate, { role: 'thread', name: 'Scratch', model: 'fake/m' })
  const helper = await sand.ask(agentCreate, { role: 'sub', parent: scratch.id, name: 'Helper', model: 'fake/m' })

  await sand.ask(memorySave, { agentId: lantern.id, kind: 'rule', topic: 'deploy', text: 'Lantern private rule.' })
  await sand.ask(memorySave, { agentId: atlas.id, kind: 'decision', topic: 'storage', text: 'Use CSV files for storage.' })
  await sand.ask(memorySave, { agentId: qa.id, kind: 'rule', topic: 'checks', text: 'QA private rule.' })

  await expect(sand.ask(memorySave, { agentId: scratch.id, kind: 'rule', topic: 'nope', text: 'Denied.' })).rejects.toThrow('does not have private memory')
  await expect(sand.ask(memoryList, { agentId: helper.id })).rejects.toThrow('does not have private memory')

  await sand.turns.run(sand.sessions.require(lantern.id), 'Check lantern memory')
  await sand.turns.run(sand.sessions.require(atlas.id), 'Check atlas memory')
  await sand.turns.run(sand.sessions.require(qa.id), 'Check qa memory')
  await sand.turns.run(sand.sessions.require(scratch.id), 'Check scratch memory')
  await sand.turns.run(sand.sessions.require(helper.id), 'Check helper memory')

  const [botReq1, projectReq1, internalReq1, threadReq1, subReq1] = sand.requests('fake').map(parseBody)

  expect(JSON.stringify(botReq1!.system)).toContain('Lantern private rule.')
  expect(JSON.stringify(botReq1!.system)).not.toContain('Use CSV files for storage.')
  expect(JSON.stringify(botReq1!.system)).not.toContain('QA private rule.')
  expect(toolNamesOf(botReq1!)).toContain('memory')

  expect(JSON.stringify(projectReq1!.system)).toContain('Use CSV files for storage.')
  expect(JSON.stringify(projectReq1!.system)).not.toContain('Lantern private rule.')
  expect(JSON.stringify(projectReq1!.system)).not.toContain('QA private rule.')
  expect(toolNamesOf(projectReq1!)).toContain('memory')

  expect(JSON.stringify(internalReq1!.system)).toContain('QA private rule.')
  expect(JSON.stringify(internalReq1!.system)).not.toContain('Lantern private rule.')
  expect(JSON.stringify(internalReq1!.system)).not.toContain('Use CSV files for storage.')
  expect(toolNamesOf(internalReq1!)).toContain('memory')

  expect(JSON.stringify(threadReq1!.system)).not.toContain('## Your memory')
  expect(toolNamesOf(threadReq1!)).not.toContain('memory')
  expect(JSON.stringify(subReq1!.system)).not.toContain('## Your memory')
  expect(toolNamesOf(subReq1!)).not.toContain('memory')

  await sand.ask(memorySave, { agentId: lantern.id, kind: 'rule', topic: 'release', text: 'Always verify checksums before publish.' })
  await sand.turns.run(sand.sessions.require(lantern.id), 'Confirm updated rules')

  const botReq2 = parseBody(sand.requests('fake')[5]!)
  expect(JSON.stringify(botReq2.system)).toContain('Always verify checksums before publish.')

  const superseded = await runRegisteredTool(sand, sand.sessions.require(atlas.id), 'memory', {
    action: 'save',
    kind: 'decision',
    topic: 'storage',
    text: 'Use SQLite for local storage.',
  })
  expect(superseded.isError).toBe(false)
  expect(superseded.text).toContain('It replaces')
  const atlasMemory = await sand.ask(memoryList, { agentId: atlas.id })
  expect(atlasMemory.entries).toHaveLength(1)
  expect(atlasMemory.entries[0]!.text).toBe('Use SQLite for local storage.')
  expect(atlasMemory.entries[0]!.supersedes).toBeTruthy()

  await sand.ask(contextCompact, { session: atlas.id, owner: 'project' })
  await sand.turns.run(sand.sessions.require(atlas.id), 'Continue after compaction')

  const compactionReq = parseBody(sand.requests('fake')[6]!)
  const compactionText = JSON.stringify(compactionReq)
  expect(compactionText).toContain('Use CSV files for storage.')
  expect(compactionText).toContain('Use SQLite for local storage.')

  const postCompactReq = parseBody(sand.requests('fake')[7]!)
  expect(postCompactReq.messages?.[0]?.content?.[0]?.text).toStartWith('Summary of the earlier conversation:\n\nCompacted summary using SQLite.')
})

test('enforces workplace comms, top-level notification firewall, no auto-parent turn notices, hop guard, and spend rollup', async () => {
  const hostHome = makeTempDir('sand-unified-notify-host-')
  const pushed: Push[] = []
  host = await startHost(hostHome, [], app => {
    const hostHub = app.get(hub)
    if (!hostHub) throw new Error('host hub did not start')
    hostHub.handle(notifySend, async push => {
      pushed.push(push)
    })
  })

  sand = await startSand(
    [
      {
        id: 'fake',
        models: ['m'],
        api: 'anthropic',
        price: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 },
        replies: [
          callTool('ask_approval'),
          said('Sub finished.'),
          callTool('ask_approval'),
          said('Internal finished.'),
          said('Thread finished.'),
          [{ type: 'hold' }],
          [{ type: 'hold' }],
          [{ type: 'hold' }],
          [{ type: 'hold' }],
        ],
      },
    ],
    {
      plugins: ['core/agents', 'devices/notify'],
      host,
    },
  )

  sand.tool('ask_approval', (_input, context) => {
    const stop = context.wait({ kind: 'permission', call: 'perm-1', title: 'Approve step' })
    stop()
    return 'approved'
  })

  const atlas = await sand.ask(agentCreate, { role: 'project', name: 'Atlas', budget: 10, model: 'fake/m' })
  const cedar = await sand.ask(agentCreate, { role: 'project', name: 'Cedar', model: 'fake/m' })
  const lantern = await sand.ask(agentCreate, { role: 'bot', name: 'Lantern', model: 'fake/m' })
  const scratch = await sand.ask(agentCreate, { role: 'thread', name: 'Scratch', model: 'fake/m' })
  const qa = await sand.ask(agentCreate, { role: 'internal', parent: atlas.id, name: 'QA', model: 'fake/m' })
  const worker = await sand.ask(agentCreate, { role: 'sub', parent: atlas.id, name: 'Worker', model: 'fake/m' })
  const cedarQa = await sand.ask(agentCreate, { role: 'internal', parent: cedar.id, name: 'Cedar QA', model: 'fake/m' })

  expect(sand.agents.canMessage(qa.id, atlas.id)).toBe(true)
  expect(sand.agents.canMessage(qa.id, cedarQa.id)).toBe(false)
  await expect(sand.agents.send(cedarQa.id, 'cross-project ping', { from: qa.id })).rejects.toThrow('cannot message')

  await sand.turns.run(sand.sessions.require(worker.id), 'Run worker task', { origin: 'agent' })
  await sand.turns.run(sand.sessions.require(qa.id), 'Run qa task', { origin: 'job' })
  await sand.notify.routeAttention(
    { agentId: qa.id, role: 'thread' },
    { kind: 'needs', title: 'Spoofed escalation', text: 'Child claiming thread role' },
  )

  expect(pushed).toEqual([])
  expect(messageEntriesOf(sand.sessions.require(atlas.id))).toEqual([])
  expect(sand.turns.list(sand.sessions.require(atlas.id))).toEqual([])

  await sand.turns.run(sand.sessions.require(scratch.id), 'Run top-level thread task', { origin: 'user' })
  await until(() => pushed.length === 1)
  expect(pushed[0]).toEqual({
    kind: 'finished',
    title: sand.sessions.require(scratch.id).title,
    text: 'Thread finished.',
    agentId: scratch.id,
    role: 'thread',
  })

  await sand.notify.routeAttention(
    { agentId: lantern.id, role: 'bot' },
    { kind: 'needs', title: 'Lantern needs approval', text: 'Approve release deploy' },
  )
  await until(() => pushed.length === 2)
  expect(pushed[1]).toEqual({
    kind: 'needs',
    title: 'Lantern needs approval',
    text: 'Approve release deploy',
    agentId: lantern.id,
    role: 'bot',
  })

  const relayNames = ['Quartz', 'Maple', 'Birch', 'Flint', 'Slate', 'Cobalt']
  const relays = await Promise.all(
    relayNames.map(name => sand!.ask(agentCreate, { role: 'bot', name, model: 'fake/m' })),
  )
  const [b1, b2, b3, b4, b5, b6] = relays
  await sand.agents.send(b2!.id, 'hop 1', { from: b1!.id })
  await sand.agents.send(b3!.id, 'hop 2', { from: b2!.id })
  await sand.agents.send(b4!.id, 'hop 3', { from: b3!.id })
  await sand.agents.send(b5!.id, 'hop 4', { from: b4!.id })
  await expect(sand.agents.send(b1!.id, 'cycle', { from: b2!.id })).rejects.toThrow('cycle')
  await expect(sand.agents.send(b6!.id, 'hop 5', { from: b5!.id })).rejects.toThrow('hop limit')

  for (const relay of [b2!, b3!, b4!, b5!]) {
    sand.turns.interrupt(sand.sessions.require(relay.id))
  }

  sand.sessions.require(atlas.id).append('usage', usageRecord('u-atlas', 3))
  sand.sessions.require(qa.id).append('usage', usageRecord('u-qa', 4))
  const beforeLimit = await sand.ask(agentGet, { agentId: atlas.id })
  expect(beforeLimit?.spentOwn).toBeCloseTo(3, 5)
  expect(beforeLimit?.spent).toBeCloseTo(7, 5)
  expect(beforeLimit?.hold).toBeUndefined()

  sand.sessions.require(worker.id).append('usage', usageRecord('u-worker', 5))
  const afterLimit = await sand.ask(agentGet, { agentId: atlas.id })
  const qaAfterLimit = await sand.ask(agentGet, { agentId: qa.id })
  expect(afterLimit?.spentOwn).toBeCloseTo(3, 5)
  expect(afterLimit?.spent).toBeCloseTo(12, 5)
  expect(afterLimit?.hold).toBe('limit')
  expect(qaAfterLimit?.hold).toBe('limit')
  await expect(sand.ask(agentSend, { agentId: atlas.id, prompt: 'blocked by budget' })).rejects.toThrow()
})

test('executes collapsed action-based agent, folder, schedule, and plan tools end-to-end through the tool registry', async () => {
  const harborPath = makeTempDir('sand-tool-harbor-')
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [], api: 'anthropic' }], {
    plugins: [
      'core/folders',
      'core/agents',
      'core/watch',
      'automation/schedules',
      'automation/watches',
      'agent/schedule',
      'agent/mcp-server',
      'agent/threads-mcp',
      'agent/projects-mcp',
      'bots/bots',
      'bots/turns',
      'bots/plan',
    ],
  })

  const atlas = await sand.ask(agentCreate, { role: 'project', name: 'Atlas', model: 'fake/m' })
  const atlasSession = sand.sessions.require(atlas.id)

  const addedFolder = await runRegisteredTool(sand, atlasSession, 'folder', {
    action: 'add',
    folder: harborPath,
    name: 'Harbor',
  })
  expect(addedFolder.isError).toBe(false)
  expect(addedFolder.text).toContain('Harbor')

  const listedFolders = await runRegisteredTool(sand, atlasSession, 'folder', { action: 'list' })
  expect(listedFolders.isError).toBe(false)
  expect(listedFolders.text).toContain('Harbor')
  const [savedFolder] = (await sand.ask(folderList, {})).folders
  expect(savedFolder).toBeDefined()

  const removedFolder = await runRegisteredTool(sand, atlasSession, 'folder', {
    action: 'remove',
    id: savedFolder!.id,
  })
  expect(removedFolder.isError).toBe(false)
  expect((await sand.ask(folderList, {})).folders).toEqual([])

  const createdAgent = await runRegisteredTool(sand, atlasSession, 'agent', {
    action: 'create',
    role: 'internal',
    parent: atlas.id,
    name: 'Reviewer',
  })
  expect(createdAgent.isError).toBe(false)
  expect(createdAgent.text).toContain('Reviewer')

  const listedAgents = await runRegisteredTool(sand, atlasSession, 'agent', {
    action: 'list',
    parent: atlas.id,
  })
  expect(listedAgents.isError).toBe(false)
  expect(listedAgents.text).toContain('Reviewer')
  const [reviewer] = await sand.ask(agentChildren, { agentId: atlas.id })
  expect(reviewer).toBeDefined()

  const updatedAgent = await runRegisteredTool(sand, atlasSession, 'agent', {
    action: 'update',
    agentId: reviewer!.id,
    name: 'Lead Reviewer',
  })
  expect(updatedAgent.isError).toBe(false)
  expect((await sand.ask(agentGet, { agentId: reviewer!.id }))?.name).toBe('Lead Reviewer')

  const deletedAgent = await runRegisteredTool(sand, atlasSession, 'agent', {
    action: 'delete',
    agentId: reviewer!.id,
  })
  expect(deletedAgent.isError).toBe(false)
  expect(await sand.ask(agentGet, { agentId: reviewer!.id })).toBeUndefined()

  const addedSchedule = await runRegisteredTool(sand, atlasSession, 'schedule', {
    action: 'add',
    kind: 'routine',
    agentId: atlas.id,
    name: 'Daily Triage',
    instructions: 'Check open issues.',
    in_minutes: 30,
  })
  expect(addedSchedule.isError).toBe(false)
  expect(addedSchedule.text).toContain('Daily Triage')

  const listedSchedules = await runRegisteredTool(sand, atlasSession, 'schedule', {
    action: 'list',
    agentId: atlas.id,
  })
  expect(listedSchedules.isError).toBe(false)
  expect(listedSchedules.text).toContain('Daily Triage')
  const [routine] = sand.schedules.list(atlas.id)
  expect(routine).toBeDefined()

  const pausedSchedule = await runRegisteredTool(sand, atlasSession, 'schedule', {
    action: 'pause',
    id: routine!.id,
    paused: true,
  })
  expect(pausedSchedule.isError).toBe(false)
  expect(sand.schedules.list(atlas.id)[0]?.paused).toBe(true)

  const removedSchedule = await runRegisteredTool(sand, atlasSession, 'schedule', {
    action: 'remove',
    id: routine!.id,
  })
  expect(removedSchedule.isError).toBe(false)
  expect(sand.schedules.list(atlas.id)).toEqual([])

  const bot = await sand.ask(botCreate, { name: 'Lantern' })
  const botSession = sand.sessions.require(bot.id)

  const wrotePlan = await runRegisteredTool(sand, botSession, 'plan', {
    action: 'write',
    text: '## Next\n- Ship release\n- Write notes\n',
  })
  expect(wrotePlan).toEqual({ isError: false, text: 'Saved' })

  const readPlan = await runRegisteredTool(sand, botSession, 'plan', { action: 'read' })
  expect(readPlan).toEqual({ isError: false, text: '## Next\n- Ship release\n- Write notes\n' })

  const editedPlan = await runRegisteredTool(sand, botSession, 'plan', {
    action: 'write',
    edits: [{ old_string: '- Ship release', new_string: '- Ship release (done)' }],
  })
  expect(editedPlan).toEqual({ isError: false, text: 'Saved' })

  const readUpdatedPlan = await runRegisteredTool(sand, botSession, 'plan', { action: 'read' })
  expect(readUpdatedPlan.text).toContain('- Ship release (done)')
})
