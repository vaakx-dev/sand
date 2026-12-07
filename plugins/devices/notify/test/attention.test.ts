import type { AgentRole, Agents, AgentSummary } from '@sand/agents/contract'
import type { Session, Sessions } from '@sand/chats/contract'
import type { Conversation, Engine, SendInput } from '@sand/engine/contract'
import { startHost, startSand, type Sand, type TestHost } from '@sand/harness'
import { until } from '@sand/harness/until'
import { hub } from '@sand/host-hub/contract'
import type { HostChannel } from '@sand/host-runtimes/contract'
import type { Turns } from '@sand/turns-contract/contract'
import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type NeedsYouItem, notifySend, type Push } from '../src/contract'
import { loadNeedsYou } from '../src/host/needs-you'
import { createAttention } from '../src/runtime/attention'

let home: string | undefined
let sand: Sand | undefined
let host: TestHost | undefined

afterEach(async () => {
  await sand?.stop()
  await host?.stop()
  if (home) rmSync(home, { recursive: true, force: true })
  sand = host = home = undefined
})

function stubSession(id: string, options: { kind?: 'chat' | 'agent'; parent?: string | null; title?: string } = {}): Session {
  return {
    id,
    kind: options.kind ?? 'chat',
    cwd: '/tmp',
    parent: options.parent ?? null,
    title: options.title ?? id,
    append: () => {
      throw new Error('unused')
    },
    path: () => [],
    entries: () => [],
  } as unknown as Session
}

function stubAgent(id: string, role: AgentRole, name: string, parent?: string): AgentSummary {
  const now = Date.now()
  return {
    id,
    role,
    ...(parent && { parent }),
    name,
    initial: name[0]?.toUpperCase() ?? 'A',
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
  }
}

function harness(records: AgentSummary[], sessionList: Session[]) {
  const pushed: Push[] = []
  const sent: Array<{ to: string; input: SendInput }> = []
  const byId = new Map(records.map(record => [record.id, record]))
  const sessionsById = new Map(sessionList.map(session => [session.id, session]))

  const host = {
    call: async (req: unknown, input: unknown) => {
      if (req === notifySend) pushed.push(input as Push)
      return undefined as never
    },
  } as unknown as Pick<HostChannel, 'call'>

  const agents = {
    get: (id: string) => byId.get(id),
  } as unknown as Agents

  const engine = {
    agentOf: (conversation: Conversation) => {
      const found = byId.get(conversation.id)
      if (found) return { role: found.role, ...(found.parent && { parent: found.parent }) }
      return { role: conversation.role ?? 'thread', ...(conversation.parent && { parent: conversation.parent }) }
    },
  } as unknown as Engine

  const sessions = {
    open: (id: string) => sessionsById.get(id),
  } as unknown as Sessions

  const turns = {
    send: async (session: Session, input: SendInput) => {
      sent.push({ to: session.id, input })
      return { disposition: 'started' as const, turn: 'turn-1' }
    },
  } as unknown as Turns

  const attention = createAttention({
    host,
    agents: () => agents,
    engine: () => engine,
    orchestrator: () => undefined,
    sessions: () => sessions,
    turns: () => turns,
  })

  return { attention, pushed, sent }
}

test('top-level roles (bot, project, thread) and system notices reach the user via notifySend', async () => {
  const bot = stubAgent('bot-1', 'bot', 'Errands')
  const project = stubAgent('proj-1', 'project', 'Atlas')
  const thread = stubAgent('thread-1', 'thread', 'Garden plan')
  const { attention, pushed, sent } = harness([bot, project, thread], [stubSession('bot-1'), stubSession('proj-1'), stubSession('thread-1')])

  await attention.routeAttention({ agentId: bot.id, role: 'bot' }, { kind: 'routine', title: 'Call Ana', text: 'Time to call Ana.' })
  await attention.routeAttention({ agentId: project.id, role: 'project' }, { kind: 'paused', title: 'Atlas', text: 'Reached monthly budget' })
  await attention.routeAttention({ agentId: thread.id, role: 'thread' }, { kind: 'finished', title: 'Garden plan', text: 'Done.' })
  await attention.routeAttention(undefined, { kind: 'needs', title: 'Shed PC', text: 'Needs password' })

  expect(pushed).toEqual([
    { kind: 'routine', title: 'Call Ana', text: 'Time to call Ana.', agentId: 'bot-1', role: 'bot' },
    { kind: 'paused', title: 'Atlas', text: 'Reached monthly budget', agentId: 'proj-1', role: 'project' },
    { kind: 'finished', title: 'Garden plan', text: 'Done.', agentId: 'thread-1', role: 'thread' },
    { kind: 'needs', title: 'Shed PC', text: 'Needs password' },
  ])
  expect(sent).toEqual([])
})

test('child roles (internal and sub) never notify the user and never auto-notify their parent', async () => {
  const lead = stubAgent('proj-1', 'project', 'Atlas')
  const internal = stubAgent('int-1', 'internal', 'Docs', lead.id)
  const sub = stubAgent('sub-1', 'sub', 'Link checker', lead.id)
  const orphan = stubAgent('sub-orphan', 'sub', 'Orphan worker')

  const { attention, pushed, sent } = harness(
    [lead, internal, sub, orphan],
    [
      stubSession(lead.id, { title: 'Atlas' }),
      stubSession(internal.id, { parent: lead.id, title: 'Docs' }),
      stubSession(sub.id, { kind: 'agent', parent: lead.id, title: 'Link checker' }),
      stubSession(orphan.id, { kind: 'agent', parent: null }),
    ],
  )

  await attention.routeAgent({ agentId: internal.id, role: 'internal' }, { kind: 'needs', title: 'Harbor login', text: 'Needs credentials', leadNote: 'Use the team vault.' })
  await attention.routeAgent({ agentId: sub.id, role: 'sub' }, { kind: 'failed', title: 'Out of memory', text: 'Worker exceeded limit' })
  await attention.routeAttention({ agentId: internal.id, role: 'thread' }, { kind: 'needs', title: 'Spoofed', text: 'Tried to claim thread role' })
  await attention.routeAgent({ agentId: orphan.id, role: 'sub' }, { kind: 'needs', title: 'Help', text: 'Blocked' })

  expect(pushed).toEqual([])
  expect(sent).toEqual([])
})

test('child turns (internal and sub) never push to the user or wake their parent on turnEnd or wait', async () => {
  const pushed: Push[] = []
  home = mkdtempSync(join(tmpdir(), 'sand-notify-turns-'))
  host = await startHost(home, [], app => void app.get(hub)!.handle(notifySend, async push => void pushed.push(push)))
  sand = await startSand(
    [
      {
        id: 'fake',
        models: ['m'],
        api: 'anthropic',
        replies: [
          [{ type: 'call', name: 'ask', input: {} }],
          [{ type: 'text', text: 'Sub done.' }],
          [{ type: 'call', name: 'ask', input: {} }],
          [{ type: 'text', text: 'Internal done.' }],
          [{ type: 'text', text: 'Top-level done.' }],
        ],
      },
    ],
    {
      plugins: ['core/agents', 'devices/notify'],
      host,
    },
  )
  sand.tool('ask', (_input, context) => {
    const stop = context.wait({ kind: 'permission', call: 'call-1', title: 'Approve action' })
    stop()
    return 'approved'
  })

  const lead = sand.sessions.require(sand.agent({ role: 'project', name: 'Lead', model: 'fake/m' }).id)
  const sub = sand.sessions.require(sand.agent({ role: 'sub', parent: lead.id, name: 'Sub', model: 'fake/m' }).id)
  const internal = sand.sessions.require(sand.agent({ role: 'internal', parent: lead.id, name: 'Internal', model: 'fake/m' }).id)
  const parent = sand.chat('fake/m')

  await sand.turns.run(sub, 'Run sub task', { origin: 'agent' })
  await sand.turns.run(internal, 'Run internal task', { origin: 'job' })

  expect(pushed).toEqual([])
  expect(lead.path().filter(entry => entry.type === 'message')).toEqual([])
  expect(sand.turns.list(lead)).toEqual([])

  await sand.turns.run(parent, 'Run top-level task', { origin: 'user' })
  await until(() => pushed.length === 1)
  expect(pushed).toEqual([{ kind: 'finished', title: parent.title, text: 'Top-level done.', agentId: parent.id, role: 'thread' }])
})

test('loadNeedsYou accepts top-level items, rejects child roles, persists, and dismisses', async () => {
  home = mkdtempSync(join(tmpdir(), 'sand-needs-you-'))
  const changes: NeedsYouItem[][] = []
  const store = await loadNeedsYou(home, 'pc-1', items => changes.push(items))

  const added = await store.add({
    agentId: 'bot-1',
    role: 'bot',
    reason: 'permission',
    title: 'Approve command',
    text: 'Run database backup',
    fromChildId: 'sub-9',
  })

  expect(added.agentId).toBe('bot-1')
  expect(added.role).toBe('bot')
  expect(added.fromChildId).toBe('sub-9')
  expect(store.list()).toHaveLength(1)
  expect(changes).toHaveLength(1)

  await expect(
    store.add({
      agentId: 'sub-9',
      role: 'sub' as unknown as 'bot',
      reason: 'permission',
      title: 'Blocked',
      text: 'Child cannot emit NeedsYou',
    }),
  ).rejects.toThrow(/Child agent role/)

  const reloaded = await loadNeedsYou(home, 'pc-1', () => {})
  expect(reloaded.list()).toEqual([added])

  expect(await reloaded.dismiss(added.id)).toBe(true)
  expect(reloaded.list()).toEqual([])
  expect(await reloaded.dismiss(added.id)).toBe(false)
})
