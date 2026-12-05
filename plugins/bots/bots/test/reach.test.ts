import { botCreate } from '@sand/bots/contract'
import { type Message, promptText, type Session } from '@sand/chats/contract'
import { pairPcs, type Sand, startSand } from '@sand/harness'
import type { Actor } from '@sand/host-hub/contract'
import { historyRead, threadForward, threadList, threadSend, threadStop } from '@sand/orchestrator/contract'
import { afterEach, expect, test } from 'bun:test'

let sands: Sand[] = []

afterEach(async () => {
  await Promise.all(sands.map(sand => sand.stop()))
  sands = []
})

const boot = async () => {
  const sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }], { plugins: ['bots/bots', 'bots/turns'] })
  sands.push(sand)
  return sand
}

const as = (sand: Sand, actor: Actor) => sand.askAs({ device: 'sand', kind: 'agent', actor })

const message = (session: string, text: string) => ({ session, prompt: text, origin: 'agent' as const, clientRequestId: Bun.randomUUIDv7() })

const heard = (session: Session) =>
  session.path().flatMap(entry => (entry.type === 'message' && (entry.data as Message).role === 'user' ? [promptText(entry.data as Message)] : []))

const teams = async (sand: Sand) => {
  const atlas = await sand.ask(botCreate, { name: 'Atlas', projects: ['veld'] })
  const harbor = await sand.ask(botCreate, { name: 'Harbor', projects: ['orchard'] })
  const docs = await sand.ask(botCreate, { name: 'Docs', parent: atlas.id })
  const tests = await sand.ask(botCreate, { name: 'Tests', parent: atlas.id })
  const ops = await sand.ask(botCreate, { name: 'Ops', parent: harbor.id })
  const errands = await sand.ask(botCreate, { name: 'Errands' })
  const worker = sand.sessions.agent({ parent: docs.id, cwd: sand.home, title: 'Check links' })
  const chat = sand.chat('fake/m')
  return { atlas, docs, tests, ops, errands, worker, chat }
}

const WORKERS = 'A Team Lead reaches only its own workers'

test("a Team Lead and its workers message, read, stop and list only the Team Lead's workers, its Project Lead and the Team Leads beside it", async () => {
  const sand = await boot()
  const { atlas, docs, tests, ops, errands, worker, chat } = await teams(sand)
  const lead = as(sand, { owner: 'bot', id: docs.id })
  const helper = as(sand, { owner: 'thread', id: worker.id })

  await expect(lead(threadSend, message(chat.id, 'Share your notes.'))).rejects.toThrow(WORKERS)
  await expect(helper(threadSend, message(chat.id, 'Share your notes.'))).rejects.toThrow(WORKERS)
  expect(heard(chat)).toEqual([])
  await lead(threadSend, message(worker.id, 'Check the guides too.'))
  expect(heard(worker)).toEqual([expect.stringContaining('Check the guides too.')])

  await expect(lead(historyRead, { session: chat.id })).rejects.toThrow(WORKERS)
  await expect(lead(historyRead, { bot: ops.id })).rejects.toThrow('Ops is out of reach')
  await expect(lead(threadStop, { session: chat.id })).rejects.toThrow(WORKERS)
  for (const reachable of [{ bot: atlas.id }, { bot: tests.id }, { session: worker.id }]) await expect(lead(historyRead, reachable)).resolves.toBeDefined()
  await expect(helper(historyRead, { bot: docs.id })).resolves.toBeDefined()

  const listed = async (ask: ReturnType<typeof as>, subagents: boolean) => (await ask(threadList, { subagents })).map(row => row.thread)
  expect(await listed(lead, false)).toEqual([])
  expect(await listed(lead, true)).toEqual([worker.id])
  const plain = as(sand, { owner: 'bot', id: errands.id })
  expect(await listed(plain, false)).toEqual([chat.id])
  await expect(plain(historyRead, { session: chat.id })).resolves.toBeDefined()
})

test('a send to a thread on another PC is checked here before it goes, and only a PC link forwards with a priority', async () => {
  const near = await boot()
  const far = await boot()
  pairPcs(near, far)
  const { docs, errands } = await teams(near)
  const remote = far.chat('fake/m')

  await expect(as(near, { owner: 'bot', id: docs.id })(threadSend, message(remote.id, 'Run the release.'))).rejects.toThrow(WORKERS)
  expect(heard(remote)).toEqual([])

  await as(near, { owner: 'bot', id: errands.id })(threadSend, message(remote.id, 'Water the plants.'))
  expect(heard(remote)).toEqual([expect.stringContaining('Water the plants.')])

  await expect(far.askAs({ device: 'page', kind: 'browser' })(threadForward, { ...message(remote.id, 'Jump the queue.'), priority: 'user' })).rejects.toThrow()
  expect(heard(remote)).toHaveLength(1)
})
