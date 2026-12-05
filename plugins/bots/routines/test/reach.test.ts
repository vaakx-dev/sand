import { routineCreate, routineList } from '@sand/bot-routines/contract'
import { botCreate } from '@sand/bots/contract'
import { startSand, type Sand } from '@sand/harness'
import { afterEach, expect, test } from 'bun:test'

let sand: Sand

afterEach(() => sand.stop())

test("a Team Lead and its workers list only the routines of the Team Lead, its Project Lead and the Team Leads beside it", async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }], { plugins: ['automation/schedules', 'bots/bots', 'bots/turns', 'bots/routines'] })
  const { ask } = sand
  const atlas = await ask(botCreate, { name: 'Atlas', projects: ['veld'] })
  const harbor = await ask(botCreate, { name: 'Harbor', projects: ['orchard'] })
  const docs = await ask(botCreate, { name: 'Docs', parent: atlas.id })
  const ops = await ask(botCreate, { name: 'Ops', parent: harbor.id })
  for (const bot of [atlas, docs, ops]) await ask(routineCreate, { bot: bot.id, name: `${bot.name} check`, instructions: 'Look things over.', at: '2030-01-01 09:00', zone: 'UTC' })
  const worker = sand.sessions.agent({ parent: docs.id, cwd: sand.home, title: 'Check links' })

  const names = async (listed: Promise<{ name: string }[]>) => (await listed).map(routine => routine.name).toSorted()
  const asDocs = sand.askAs({ device: 'sand', kind: 'agent', actor: { owner: 'bot', id: docs.id } })
  const asWorker = sand.askAs({ device: 'sand', kind: 'agent', actor: { owner: 'thread', id: worker.id } })
  expect(await names(asDocs(routineList, {}))).toEqual(['Docs check'])
  expect(await names(asDocs(routineList, { bot: atlas.id }))).toEqual(['Atlas check'])
  expect(await names(asWorker(routineList, {}))).toEqual(['Atlas check', 'Docs check'])
  for (const asTeam of [asDocs, asWorker]) await expect(asTeam(routineList, { bot: ops.id })).rejects.toThrow('Ops is out of reach')
  expect(await ask(routineList, {})).toHaveLength(3)
})
