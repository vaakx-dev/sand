import { botCreate, botDelete, botList, botRemoveWire, type BotSummary, botUpdate, jobCreate } from '@sand/bots/contract'
import { startSand, type Sand } from '@sand/harness'
import type { Actor } from '@sand/host-hub/contract'
import { modelSettings } from '@sand/model/contract'
import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let sand: Sand | undefined
let shared: string | undefined

afterEach(async () => {
  await sand?.stop()
  sand = undefined
  if (shared) rmSync(shared, { recursive: true, force: true })
  shared = undefined
})

const start = async (home?: string) => {
  sand = await startSand([{ id: 'fake', models: ['m', 'n'], replies: [] }], { home, plugins: ['bots/bots'] })
  return sand
}

const listed = async (id: string) => (await sand!.ask(botList, {})).find(bot => bot.id === id)

const as = (actor: Actor) => sand!.askAs({ device: 'sand', kind: 'agent', actor })

const asBot = (bot: BotSummary) => as({ owner: 'bot', id: bot.id })

test('a Team Lead sits under a Project Lead within its projects, and a Project Lead keeps the projects its Team Leads work on', async () => {
  shared = mkdtempSync(join(tmpdir(), 'sand-bots-'))
  const { ask } = await start(shared)
  const atlas = await ask(botCreate, { name: 'Atlas', projects: ['veld', 'orchard'] })
  const errands = await ask(botCreate, { name: 'Errands' })
  const docs = await ask(botCreate, { name: 'Docs', parent: atlas.id, domain: 'Guides and help pages', projects: ['veld'] })
  const tests = await ask(botCreate, { name: 'Tests', parent: atlas.id })
  expect(tests.projects).toEqual(['veld', 'orchard'])

  await expect(ask(botCreate, { name: 'Lost', parent: 'nowhere' })).rejects.toThrow('No bot nowhere')
  await expect(ask(botCreate, { name: 'Lost', parent: errands.id })).rejects.toThrow("Errands isn't a Project Lead")
  await expect(ask(botCreate, { name: 'Deep', parent: docs.id })).rejects.toThrow("Docs isn't a Project Lead")
  await expect(ask(botCreate, { name: 'Wide', parent: atlas.id, projects: ['meadow'] })).rejects.toThrow("works only on its Project Lead's projects: veld, orchard")
  await expect(ask(botUpdate, { bot: atlas.id, patch: { parent: atlas.id } })).rejects.toThrow("can't be its own Project Lead")
  const harbor = await ask(botCreate, { name: 'Harbor', projects: ['veld'] })
  await expect(ask(botUpdate, { bot: atlas.id, patch: { parent: harbor.id } })).rejects.toThrow("Atlas has Team Leads, so it can't be one")
  await expect(ask(botUpdate, { bot: atlas.id, patch: { projects: ['veld'] } })).rejects.toThrow('Tests, a Team Lead of Atlas, works on veld, orchard: narrow or move it first')
  await expect(ask(botUpdate, { bot: atlas.id, patch: { projects: [] } })).rejects.toThrow('Atlas has Team Leads, so it needs a project')

  await ask(botUpdate, { bot: tests.id, patch: { projects: ['veld'] } })
  expect(await ask(botUpdate, { bot: atlas.id, patch: { projects: ['veld'] } })).toMatchObject({ projects: ['veld'] })
  expect(await ask(botUpdate, { bot: docs.id, patch: { parent: harbor.id } })).toMatchObject({ parent: harbor.id })
  await sand!.stop()

  const after = await start(shared)
  const team = (await after.ask(botList, {})).map(({ name, parent, domain }) => ({ name, parent, domain }))
  expect(team).toEqual([
    { name: 'Atlas', parent: null, domain: '' },
    { name: 'Errands', parent: null, domain: '' },
    { name: 'Docs', parent: harbor.id, domain: 'Guides and help pages' },
    { name: 'Tests', parent: atlas.id, domain: '' },
    { name: 'Harbor', parent: null, domain: '' },
  ])
})

test("pausing a Project Lead holds its Team Leads until it resumes, and deleting it deletes them with their chats and jobs", async () => {
  const { ask, hear, sessions } = await start()
  const atlas = await ask(botCreate, { name: 'Atlas', projects: ['veld'] })
  const docs = await ask(botCreate, { name: 'Docs', parent: atlas.id })
  const tests = await ask(botCreate, { name: 'Tests', parent: atlas.id, paused: true })
  await ask(jobCreate, { bot: docs.id, title: 'Guides', goal: 'Keep the guides current.', done: 'No stale page.' })

  await ask(botUpdate, { bot: atlas.id, patch: { paused: true } })
  expect(await listed(docs.id)).toMatchObject({ paused: false, hold: 'paused' })
  await ask(botUpdate, { bot: atlas.id, patch: { paused: false } })
  expect((await listed(docs.id))?.hold).toBeUndefined()
  expect(await listed(tests.id)).toMatchObject({ paused: true, hold: 'paused' })

  const removed: string[] = []
  hear(botRemoveWire, id => void removed.push(id))
  expect(await ask(botDelete, { bot: atlas.id })).toBe(true)
  expect(removed.toSorted()).toEqual([atlas.id, docs.id, tests.id].toSorted())
  expect(await ask(botList, {})).toEqual([])
  expect(sessions.open(docs.id)).toBeUndefined()
  await expect(ask(jobCreate, { bot: docs.id, title: 'Again', goal: 'Again.', done: 'Again.' })).rejects.toThrow(`No bot ${docs.id}`)
})

test('Team Leads and their workers change no bots, Project Leads change only themselves and their Team Leads, plain bots change only plain bots, and no bot joins a team by itself', async () => {
  const { ask, home, sessions } = await start()
  const atlas = await ask(botCreate, { name: 'Atlas', projects: ['veld'] })
  const harbor = await ask(botCreate, { name: 'Harbor', projects: ['orchard'] })
  const errands = await ask(botCreate, { name: 'Errands' })
  const docs = await ask(botCreate, { name: 'Docs', parent: atlas.id })
  const ops = await ask(botCreate, { name: 'Ops', parent: harbor.id })
  const worker = sessions.agent({ parent: docs.id, cwd: home, title: 'Check links' })
  const teamRefusal = "Team Leads can't make or change bots: use agent workers, or ask your Project Lead"

  for (const team of [asBot(docs), as({ owner: 'thread', id: worker.id })]) {
    await expect(team(botCreate, { name: 'Extra' })).rejects.toThrow(teamRefusal)
    await expect(team(botUpdate, { bot: docs.id, patch: { name: 'Manuals' } })).rejects.toThrow(teamRefusal)
    await expect(team(botDelete, { bot: errands.id })).rejects.toThrow(teamRefusal)
  }
  expect(await asBot(docs)(jobCreate, { title: 'Links', goal: 'Fix dead links.', done: 'None left.' })).toMatchObject({ bot: docs.id })
  await expect(asBot(docs)(jobCreate, { bot: atlas.id, title: 'Links', goal: 'Fix dead links.', done: 'None left.' })).rejects.toThrow(
    'Only Atlas or its Project Lead can change its jobs, routines and watches',
  )

  const lead = asBot(atlas)
  expect(await lead(botCreate, { name: 'Release' })).toMatchObject({ parent: atlas.id, projects: ['veld'] })
  expect(await lead(botUpdate, { bot: docs.id, patch: { domain: 'Guides' } })).toMatchObject({ domain: 'Guides' })
  expect(await lead(jobCreate, { bot: docs.id, title: 'Index', goal: 'Index the guides.', done: 'All indexed.' })).toMatchObject({ bot: docs.id })
  await expect(lead(botUpdate, { bot: ops.id, patch: { paused: true } })).rejects.toThrow('A Project Lead changes only itself and its own Team Leads')
  await expect(lead(botUpdate, { bot: errands.id, patch: { paused: true } })).rejects.toThrow('A Project Lead changes only itself and its own Team Leads')
  await expect(lead(botCreate, { name: 'Stray', parent: null })).rejects.toThrow('A Project Lead changes only itself and its own Team Leads')
  await expect(lead(jobCreate, { bot: ops.id, title: 'Logs', goal: 'Read logs.', done: 'Read.' })).rejects.toThrow('Only Ops or its Project Lead')

  const plain = asBot(errands)
  const garden = await plain(botCreate, { name: 'Garden' })
  expect(await plain(botUpdate, { bot: garden.id, patch: { budget: 5 } })).toMatchObject({ budget: 5 })
  const plainOnly = 'A bot without projects changes only itself and other bots without projects'
  await expect(plain(botUpdate, { bot: harbor.id, patch: { budget: 5 } })).rejects.toThrow(plainOnly)
  await expect(plain(botDelete, { bot: harbor.id })).rejects.toThrow(plainOnly)
  await expect(plain(botUpdate, { bot: ops.id, patch: { paused: true } })).rejects.toThrow(plainOnly)
  await expect(plain(botUpdate, { bot: garden.id, patch: { projects: ['orchard'] } })).rejects.toThrow(plainOnly)
  await expect(plain(botCreate, { name: 'Grand', projects: ['orchard'] })).rejects.toThrow(plainOnly)

  const joinRefusal = 'A bot joins a team only when the user or that Project Lead puts it there'
  await expect(plain(botCreate, { name: 'Sneaky', parent: harbor.id })).rejects.toThrow(joinRefusal)
  await expect(plain(botUpdate, { bot: errands.id, patch: { parent: atlas.id } })).rejects.toThrow(joinRefusal)
  await expect(asBot(harbor)(botUpdate, { bot: harbor.id, patch: { parent: atlas.id, projects: ['veld'] } })).rejects.toThrow(joinRefusal)
  await expect(lead(botUpdate, { bot: docs.id, patch: { parent: harbor.id } })).rejects.toThrow(joinRefusal)
  expect(await ask(botUpdate, { bot: errands.id, patch: { parent: atlas.id } })).toMatchObject({ parent: atlas.id })

  expect(await ask(botDelete, { bot: ops.id })).toBe(true)
})

test("a bot's model, effort and speed live on its chat, so its turns use them, and null goes back to the default", async () => {
  const { ask, app, sessions } = await start()
  const bot = await ask(botCreate, { name: 'Scout', model: 'fake/n', speed: 'fast' })
  expect(bot).toMatchObject({ model: 'fake/n', speed: 'fast', effort: null })
  expect(app.get(modelSettings)?.select(sessions.require(bot.id))?.model).toBe('fake/n')

  expect(await ask(botUpdate, { bot: bot.id, patch: { model: null, speed: null } })).toMatchObject({ model: null, speed: null })
  expect(app.get(modelSettings)?.select(sessions.require(bot.id))?.model).toBe('fake/m')
  await expect(ask(botUpdate, { bot: bot.id, patch: { effort: 'enormous' } })).rejects.toThrow('effort must be one of')
})
