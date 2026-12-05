import { botCreate, botList, botUpdate } from '@sand/bots/contract'
import type { Conversation } from '@sand/engine/contract'
import { startSand, type Sand } from '@sand/harness'
import { until } from '@sand/harness/until'
import type { Reply } from '@sand/replay/contract'
import { tools } from '@sand/tools/contract'
import { afterEach, expect, test } from 'bun:test'
import { z } from 'zod'

let sand: Sand

afterEach(() => sand.stop())

const said = (text: string) => [{ type: 'text', text }] satisfies Reply

const start = async (replies: Reply[]) => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies, api: 'anthropic' }], { plugins: ['bots/bots', 'bots/turns'] })
  return sand
}

const answered = async (bot: string, prompt: string) => {
  await sand.turns.send(sand.sessions.require(bot), { prompt, clientRequestId: prompt })
  await until(async () => (await sand.ask(botList, {})).find(listed => listed.id === bot && listed.status === 'idle' && listed.last?.role === 'assistant'))
}

const systems = () => sand.requests('fake').map(body => JSON.parse(body).system[0].text as string)

const jobIn = (system = '') => system.split('## Your job\n')[1]!.split('\n## ')[0]!

test("a Team Lead is briefed with its Project Lead and the other Team Leads, and again when a teammate's domain changes; its Project Lead with its Team Leads", async () => {
  const { ask } = await start([said('On it.'), said('Noted.'), said('Sure.')])
  const atlas = await ask(botCreate, { name: 'Atlas', projects: ['veld'] })
  const docs = await ask(botCreate, { name: 'Docs', parent: atlas.id, domain: 'Guides' })
  const tests = await ask(botCreate, { name: 'Tests', parent: atlas.id, domain: 'Test suite' })

  await answered(docs.id, 'Write the setup guide')
  await ask(botUpdate, { bot: tests.id, patch: { domain: 'Test suite and CI' } })
  await answered(docs.id, 'Thanks')
  await answered(atlas.id, 'Status?')

  const [first, second, lead] = systems()
  expect(first).toContain(`You are a Team Lead under Atlas (bot ${atlas.id}).`)
  expect(first).toContain(`- Tests (bot ${tests.id}): Test suite\n`)
  expect(second).toContain(`- Tests (bot ${tests.id}): Test suite and CI`)
  expect(lead).toContain(`- Docs (bot ${docs.id}): Guides\n- Tests (bot ${tests.id}): Test suite and CI`)
  expect(lead).not.toContain('You are a Team Lead')
  expect(jobIn(first)).toContain('Reply to Atlas first')
  expect(jobIn(first)).not.toContain('user')
  expect(jobIn(lead)).toContain('Reply to the user first')
})

test('a Team Lead and its workers have no thread_start, while its Project Lead keeps it', async () => {
  const { ask, app, home, sessions } = await start([])
  app.get(tools)!.register({ name: 'thread_start', description: 'Start a thread', input: z.object({}), run: () => 'started' })
  const atlas = await ask(botCreate, { name: 'Atlas', projects: ['veld'] })
  const docs = await ask(botCreate, { name: 'Docs', parent: atlas.id })
  const worker = sessions.agent({ parent: docs.id, cwd: home, title: 'Check links' })
  const conversation = (owner: Conversation['owner'], id: string): Conversation => ({ owner, id, cwd: home, append: () => {
    throw new Error('Tests only read this conversation')
  }, path: () => [], entries: () => [] })
  const canStart = (owner: Conversation['owner'], id: string) => app.get(tools)!.names(conversation(owner, id)).includes('thread_start')

  expect([canStart('bot', atlas.id), canStart('bot', docs.id), canStart('thread', worker.id)]).toEqual([true, false, false])
})
