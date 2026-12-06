import { type Message, textOf } from '@sand/chats/contract'
import { notifySend, type Push } from '@sand/devices-notify/contract'
import type { ConversationRef } from '@sand/engine/contract'
import { startHost, startSand, type Sand, type TestHost } from '@sand/harness'
import { until } from '@sand/harness/until'
import { hub } from '@sand/host-hub/contract'
import { orchestrator } from '@sand/orchestrator/contract'
import { agents } from '@sand/agents/contract'
import type { Source } from '@sand/replay/contract'
import { tools } from '@sand/tools/contract'
import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { type Decision, permissionAsked, permissions } from '../src/contract'

let sand: Sand | undefined
let host: TestHost | undefined
let hostHome: string | undefined

afterEach(async () => {
  await sand?.stop()
  await host?.stop()
  if (hostHome) rmSync(hostHome, { recursive: true, force: true })
  sand = host = hostHome = undefined
})

const said = (text: string) => [{ type: 'text' as const, text }]

const call = (name: string, input: Record<string, unknown>) => [{ type: 'call' as const, name, input }]

const start = async (replies: Source['replies']) => {
  const pushed: Push[] = []
  hostHome = mkdtempSync(join(tmpdir(), 'sand-permissions-host-'))
  host = await startHost(hostHome, [], app => void app.get(hub)!.handle(notifySend, async push => void pushed.push(push)))
  sand = await startSand([{ id: 'fake', models: ['m'], replies, api: 'anthropic' }], {
    plugins: ['core/agents', 'agent/ask', 'agent/permissions', 'devices/notify'],
    options: { model: { default: { model: 'fake/m' } } },
    host,
  })
  const ran: string[] = []
  sand.app.get(tools)!.register({
    name: 'send_mail',
    description: 'send_mail',
    input: z.object({ to: z.string() }),
    act: ({ to }) => ({ effect: 'send', summary: `send_mail ${to}` }),
    run({ to }) {
      ran.push(to)
      return `sent to ${to}`
    },
  })
  const roster = sand.app.get(agents)!
  const refOf = (id: string): ConversationRef | undefined => {
    const found = roster.get(id)
    if (!found) return undefined
    return { owner: 'thread', id: found.id }
  }
  sand.app.get(orchestrator)!.hierarchy({
    parentOf: ref => {
      const parentId = roster.get(ref.id)?.parent
      return parentId ? refOf(parentId) : undefined
    },
    hasChildren: ref => roster.children(ref.id, 'internal').length > 0,
  })
  const atlas = roster.create({ role: 'project', name: 'Atlas' })
  const docs = roster.create({ role: 'internal', parent: atlas.id, name: 'Docs' })
  return { sand, pushed, ran, atlas: refOf(atlas.id)!, docs: refOf(docs.id)! }
}

const service = () => sand!.app.get(permissions)!

const nextAsk = () =>
  new Promise<Decision>(resolve => {
    const stop = sand!.app.on(permissionAsked, decision => {
      stop()
      resolve(decision)
    })
  })

const lastAssistant = (id: string) => {
  const entry = sand!.sessions
    .require(id)
    .path()
    .findLast(item => item.type === 'message' && (item.data as Message).role === 'assistant')
  return entry ? textOf((entry.data as Message).content) : undefined
}

const idle = (id: string, text: string) => until(() => sand!.app.get(agents)!.get(id)?.status === 'idle' && lastAssistant(id) === text)

const tell = (id: string, prompt: string) => sand!.turns.send(sand!.sessions.require(id), { prompt, clientRequestId: prompt })

const asLead = async (lead: ConversationRef, input: Record<string, unknown>) => {
  const conversation = { ...lead, cwd: '.', append: () => ({}) as never, path: () => [], entries: () => [] }
  const context = { cwd: '.', signal: new AbortController().signal, conversation, turn: 't', progress() {}, wait: () => () => {}, messaged: new AbortController().signal }
  const result = await sand!.app.get(tools)!.run({ type: 'tool_call', id: 'answer', name: 'permission_answer', input }, context)
  return result.content.map(block => (block.type === 'text' ? block.text : '')).join('')
}

const notices = (id: string) =>
  sand!.sessions
    .require(id)
    .path()
    .flatMap(entry => (entry.type === 'message' && (entry.data as Message).role === 'user' ? [textOf((entry.data as Message).content)] : []))

test("a Team Lead and its workers take their Project Lead's mode as a ceiling, and can be narrowed but never loosened past it", async () => {
  const { sand, atlas, docs } = await start([said('Started.')])
  const { thread: worker } = await sand.app.get(orchestrator)!.start({
    prompt: 'Check the links',
    cwd: sand.home,
    model: 'fake/m',
    origin: 'agent',
    clientRequestId: 'worker',
    from: docs,
    subagent: { call: 'call-1', limits: { depth: 1 } },
  })
  const helper: ConversationRef = { owner: 'thread', id: worker }

  service().setMode(atlas, 'ask')
  expect(service().mode(docs)).toEqual({ mode: 'ask', strict: false, from: atlas })
  expect(service().mode(helper)).toEqual({ mode: 'ask', strict: true, from: atlas })

  service().setMode(docs, 'off')
  expect(service().mode(docs)).toEqual({ mode: 'ask', strict: false, from: atlas })

  service().setMode(atlas, 'off')
  service().setMode(docs, 'auto')
  expect(service().mode(docs)).toEqual({ mode: 'auto', strict: false })
  expect(service().mode(helper)).toEqual({ mode: 'auto', strict: true, from: docs })
  expect(service().mode(atlas)).toEqual({ mode: 'off', strict: false })
})

test("a Team Lead's question goes to its Project Lead, never the user, which allows only what it may do itself, and the Team Lead shares its Project Lead's saved rules", async () => {
  const { sand, pushed, ran, atlas, docs } = await start([
    call('send_mail', { to: 'team' }),
    said('Docs wants to mail the team.'),
    said('Mailed the team.'),
    call('send_mail', { to: 'board' }),
    said('Docs wants to mail the board.'),
    said('The board was not mailed.'),
    call('send_mail', { to: 'press' }),
    said('Mailed the press.'),
    call('send_mail', { to: 'list' }),
    said('Mailed the list.'),
  ])
  const roster = sand.app.get(agents)!
  const harbor: ConversationRef = { owner: 'thread', id: roster.create({ role: 'project', name: 'Harbor' }).id }
  const ops: ConversationRef = { owner: 'thread', id: roster.create({ role: 'internal', parent: harbor.id, name: 'Ops' }).id }
  service().setMode(docs, 'ask')

  const first = nextAsk()
  await tell(docs.id, 'Mail the team')
  const team = await first
  await idle(atlas.id, 'Docs wants to mail the team.')
  expect(notices(atlas.id)[0]).toContain(`Child agent Docs (fromChildId: ${docs.id}): Allow send_mail? send_mail team\n\nAnswer it with permission_answer, question ${team.id}.`)
  expect(await asLead(atlas, { question: team.id, answer: 'allow' })).toBe('Allowed send_mail for Docs.')
  await idle(docs.id, 'Mailed the team.')
  expect(ran).toEqual(['team'])

  service().setMode(atlas, 'ask')
  const second = nextAsk()
  await tell(docs.id, 'Mail the board')
  const board = await second
  await idle(atlas.id, 'Docs wants to mail the board.')
  expect(service().questions()).toEqual([])
  expect(await asLead(atlas, { question: board.id, answer: 'allow' })).toContain("That call is beyond your own permissions, so you can't allow it")
  expect(await asLead(harbor, { question: board.id, answer: 'deny' })).toBe("Only a Team Lead's own Project Lead answers its questions")
  expect(await asLead(ops, { question: board.id, answer: 'deny' })).toBe('Unknown tool: permission_answer')
  expect(await asLead(atlas, { question: board.id, answer: 'deny' })).toBe('Denied send_mail for Docs.')
  await idle(docs.id, 'The board was not mailed.')
  expect(ran).toEqual(['team'])
  expect(pushed).toEqual([])

  const own = nextAsk()
  await tell(atlas.id, 'Mail the press')
  const press = await own
  expect(service().questions().map(question => question.id)).toEqual([press.id])
  service().answer(press.id, 'always')
  await idle(atlas.id, 'Mailed the press.')
  await tell(docs.id, 'Mail the list')
  await idle(docs.id, 'Mailed the list.')

  expect(ran).toEqual(['team', 'press', 'list'])
  expect(service().decisions({ conversation: docs.id }).map(({ outcome, by }) => `${outcome} ${by}`)).toEqual(['allowed rule', 'denied lead', 'allowed lead'])
  expect(pushed).toEqual([{ kind: 'needs', title: 'Atlas', text: 'Allow send_mail? send_mail press', agentId: atlas.id, role: 'project' }])
})
