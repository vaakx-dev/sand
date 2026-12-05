import { routineList } from '@sand/bot-routines/contract'
import { botCreate, botList } from '@sand/bots/contract'
import type { ConversationRef } from '@sand/engine/contract'
import { type Moment, notify } from '@sand/devices-notify/contract'
import { startSand, type Sand } from '@sand/harness'
import type { Reply } from '@sand/replay/contract'
import { until } from '@sand/harness/until'
import { tools } from '@sand/tools/contract'
import { afterEach, expect, setSystemTime, test } from 'bun:test'

let sand: Sand

afterEach(async () => {
  await sand.stop()
  setSystemTime()
})

const said = (text: string) => [{ type: 'text', text }] satisfies Reply

const at = (iso: string) => Date.parse(iso)

const conversationOf = (id: string) => ({
  id,
  owner: 'bot' as const,
  cwd: '.',
  append() {
    throw new Error('tools here do not write to the conversation')
  },
  path: () => [],
  entries: () => [],
})

const remind = async (bot: string, name: string, when: string) => {
  const context = { cwd: '.', signal: new AbortController().signal, conversation: conversationOf(bot), turn: 't', progress() {}, wait: () => () => {}, messaged: new AbortController().signal }
  const input = { name, instructions: name, at: when, zone: 'UTC' }
  await sand.app.get(tools)!.run({ type: 'tool_call', id: name, name: 'routine_create', input }, context)
}

const answered = (bot: string, text: string) => until(async () => (await sand.ask(botList, {})).some(listed => listed.id === bot && listed.status === 'idle' && listed.last?.text === text))

test("a Team Lead's finished routine stays in its own chat, while a plain bot's still reaches the user", async () => {
  setSystemTime(at('2026-11-04T17:58:00Z'))
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [said('Docs checked.'), said('Errands done.')], api: 'anthropic' }], {
    plugins: ['automation/schedules', 'agent/mcp-server', 'bots/bots', 'bots/turns', 'bots/routines'],
  })
  const atlas = await sand.ask(botCreate, { name: 'Atlas', projects: ['veld'] })
  const docs = await sand.ask(botCreate, { name: 'Docs', parent: atlas.id })
  const errands = await sand.ask(botCreate, { name: 'Errands' })
  await remind(docs.id, 'Check links', '2026-11-04 18:00')
  expect(await sand.ask(routineList, { bot: docs.id })).toHaveLength(1)
  const told: { source: ConversationRef | undefined; moment: Moment }[] = []
  sand.app.provide(notify, { routeAttention: async (source, moment) => void told.push({ source, moment }) })

  setSystemTime(at('2026-11-04T18:00:00Z'))
  await answered(docs.id, 'Docs checked.')
  await until(async () => !(await sand.ask(routineList, { bot: docs.id })).length)
  await remind(errands.id, 'Water plants', '2026-11-04 18:01')
  setSystemTime(at('2026-11-04T18:01:00Z'))
  await answered(errands.id, 'Errands done.')
  await until(() => told.length > 0)

  expect(told).toEqual([{ source: { owner: 'bot', id: errands.id }, moment: { kind: 'routine', title: 'Water plants', text: 'Errands done.' } }])
})
