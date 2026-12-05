import { botWatchCreate, botWatchList } from '@sand/bot-watches/contract'
import { botCreate } from '@sand/bots/contract'
import { startSand, type Sand } from '@sand/harness'
import { afterEach, expect, test } from 'bun:test'

let sand: Sand

afterEach(() => sand.stop())

test('a Team Lead lists only the watches of its own team, and a bot follows the state of only the bots it may message', async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }], { plugins: ['automation/watches', 'bots/bots', 'bots/turns', 'bots/watches'] })
  const { ask } = sand
  const atlas = await ask(botCreate, { name: 'Atlas', projects: ['veld'] })
  const harbor = await ask(botCreate, { name: 'Harbor', projects: ['orchard'] })
  const docs = await ask(botCreate, { name: 'Docs', parent: atlas.id })
  const tests = await ask(botCreate, { name: 'Tests', parent: atlas.id })
  const ops = await ask(botCreate, { name: 'Ops', parent: harbor.id })
  const watch = (bot: string, target: string) => ({ bot, label: 'Teammate', instructions: 'Say what changed.', kind: 'bot-state', input: { bot: target } })

  await ask(botWatchCreate, watch(docs.id, tests.id))
  await ask(botWatchCreate, watch(harbor.id, ops.id))
  await expect(ask(botWatchCreate, watch(docs.id, ops.id))).rejects.toThrow('Ops is out of reach')
  await expect(ask(botWatchCreate, watch(ops.id, atlas.id))).rejects.toThrow('Atlas is out of reach')

  const asDocs = sand.askAs({ device: 'sand', kind: 'agent', actor: { owner: 'bot', id: docs.id } })
  expect((await asDocs(botWatchList, {})).map(found => found.bot)).toEqual([docs.id])
  await expect(asDocs(botWatchList, { bot: harbor.id })).rejects.toThrow('Harbor is out of reach')
  expect(await ask(botWatchList, {})).toHaveLength(2)
})
