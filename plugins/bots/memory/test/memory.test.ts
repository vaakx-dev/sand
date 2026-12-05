import { botMemorySpace } from '@sand/bot-memory/contract'
import { botCreate, botDelete, botList } from '@sand/bots/contract'
import { startSand, type Sand } from '@sand/harness'
import { type Entry, memory as memoryService, memoryRead, type MemoryRef, memoryWrite } from '@sand/memory/contract'
import { modelSettings } from '@sand/model/contract'
import type { Source } from '@sand/replay/contract'
import { afterEach, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

let sand: Sand

const memory = () => sand.app.get(memoryService)!

const mine = (bot: string) => ({ space: botMemorySpace, id: bot })

const tiles = { space: 'project', id: 'tiles' }

afterEach(() => sand.stop())

const said = (text: string) => ({ type: 'text', text }) as const

const start = (replies: Source['replies']) =>
  startSand([{ id: 'fake', api: 'anthropic', models: ['m'], replies }], {
    plugins: ['agent/memory', 'agent/project-memory', 'bots/bots', 'bots/memory', 'bots/turns'],
    projects: [{ project: 'tiles', path: resolve('work', 'tiles') }],
  })

const talk = async (bot: string, prompt: string) => {
  const before = sand.requests('fake').length
  await sand.turns.send(sand.sessions.require(bot), { prompt, clientRequestId: prompt })
  for (let tries = 0; tries < 300; tries++) {
    const found = (await sand.ask(botList, {})).find(listed => listed.id === bot)
    if (sand.requests('fake').length > before && found?.status === 'idle' && found.last?.role === 'assistant') return
    await Bun.sleep(10)
  }
  throw new Error(`${prompt} never got an answer`)
}

const bodies = () => sand.requests('fake').map(body => JSON.parse(body))

const call = (input: Record<string, unknown>) => [{ type: 'call' as const, name: 'memory', input }]

const projectThread = () => {
  const thread = sand.sessions.thread(sand.home, { project: 'tiles' })
  sand.app.get(modelSettings)!.change(thread, { model: 'fake/m' })
  return thread
}

const write = async (ref: MemoryRef, text: string) => sand.ask(memoryWrite, { ...ref, text, etag: (await sand.ask(memoryRead, ref)).etag })

const rule = (id: string, topic: string, text: string): Entry => ({
  id,
  kind: 'rule',
  topic,
  text,
  source: 'user',
  created: Date.now(),
  updated: Date.now(),
  verifiedAt: Date.now(),
  ttlDays: null,
  supersedes: null,
  conflicts: null,
  status: 'active',
  trigger: null,
  tasks: [],
})

test("a bot's memory is its own Markdown to read and edit, starts from the files it kept before and keeps them aside, and goes when the bot does", async () => {
  sand = await start([])
  const bot = await sand.ask(botCreate, { name: 'Calendar' })
  const folder = join(sand.home, 'bots', bot.id)
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'memory.md'), '## People\n\n- Ana likes early meetings.')

  const before = await sand.ask(memoryRead, mine(bot.id))
  const after = await write(mine(bot.id), `${before.text}\n- gym: Gym on Mondays.`)

  expect(before.text).toMatch(/^## Rules\n\n- people: Ana likes early meetings\. \^[0-9a-z]{8}$/)
  expect(after.text).toContain('- gym: Gym on Mondays. ^')
  expect(existsSync(join(folder, 'memory.md'))).toBe(false)
  expect(await Bun.file(join(folder, 'migrated', 'memory.md')).text()).toBe('## People\n\n- Ana likes early meetings.')
  await expect(sand.ask(memoryRead, mine('nobody'))).rejects.toThrow('No bot nobody')
  expect(Object.keys(await memory().versions(botMemorySpace))).toEqual([bot.id])
  await sand.ask(botDelete, { bot: bot.id })
  expect(Object.keys(await memory().versions(botMemorySpace))).toEqual([])
})

test("a Team Lead reads its Project Lead's memory and its project's but writes only its own, never sees a sibling's, and the project's threads read the lead's", async () => {
  const dropLeads = call({ command: 'drop', id: 'leadrule' })
  sand = await start([dropLeads, [said('Done.')], [said('Hi.')]])
  const lead = await sand.ask(botCreate, { name: 'Atlas', projects: ['tiles'] })
  const team = await sand.ask(botCreate, { name: 'Grout', parent: lead.id, projects: ['tiles'] })
  const sibling = await sand.ask(botCreate, { name: 'Kiln', parent: lead.id, projects: ['tiles'] })
  await memory().merge(mine(lead.id), [rule('leadrule', 'orders', 'Every tile order needs a sample first.')])
  await write(mine(sibling.id), '- firing: The kiln runs overnight only.')
  await write(tiles, '- deploys: Staging goes first.')
  await write(mine(team.id), '- grout: Grey grout in wet rooms.')

  await talk(team.id, 'Forget the sample rule')
  await sand.turns.run(projectThread(), 'Hello')

  const [first, afterDrop, inThread] = bodies()
  const system = first.system[0].text
  expect(system).toContain('- grout: Grey grout in wet rooms.')
  expect(system).toContain('Read-only, from Atlas, your Project Lead:\nRules:\n- orders: Every tile order needs a sample first. ^leadrule')
  expect(system).toContain('Read-only, from the shared memory of project tiles:\nRules:\n- deploys: Staging goes first.')
  expect(system).not.toContain('kiln runs overnight')
  expect(JSON.stringify(afterDrop.messages.at(-1))).toContain('No entry leadrule in this memory')
  expect((await memory().list(mine(lead.id))).entries.map(entry => [entry.id, entry.status])).toEqual([['leadrule', 'active']])
  expect(inThread.system.map((part: { text: string }) => part.text).join('\n')).toContain("Read-only, from Atlas, this project's lead:\nRules:\n- orders: Every tile order needs a sample first.")
})

test("in a project with a Project Lead, what its threads save there waits as a candidate, and the lead keeps it into the project's memory", async () => {
  const fromThread = [
    call({ command: 'save', kind: 'rule', topic: 'grout', text: 'Grey grout in wet rooms.' }),
    call({ command: 'save', id: 'stagerul', kind: 'rule', topic: 'deploys', text: 'Staging and canary go first.' }),
    call({ command: 'drop', id: 'stagerul' }),
    [said('Done.')],
  ]
  sand = await start([...fromThread, call({ command: 'keep', id: 'canaryfx' }), [said('Kept.')]])
  const lead = await sand.ask(botCreate, { name: 'Atlas', projects: ['tiles'] })
  const proposal: Entry = { ...rule('canaryfx', 'deploys', 'Canary hosts go first.'), source: 'agent', status: 'candidate', supersedes: 'stagerul' }
  await memory().merge(tiles, [rule('stagerul', 'deploys', 'Staging goes first.'), proposal])

  await sand.turns.run(projectThread(), 'Remember the grout and deploy rules')
  await talk(lead.id, 'Look over the project memory')

  const leadSystem = bodies()[4].system[0].text
  expect(JSON.stringify(bodies()[3].messages.at(-1))).toContain('you can drop only candidates here')
  expect(leadSystem).toContain('You look after the shared memory of project tiles:\nRules:')
  expect(leadSystem).toContain('- deploys: Canary hosts go first. _(candidate)_ ^canaryfx')
  expect(leadSystem).toContain('3 candidates in the shared memory of project tiles wait for you to keep or drop.')
  expect((await memory().list(tiles)).entries.map(entry => [entry.text, entry.status])).toEqual([
    ['Canary hosts go first.', 'active'],
    ['Grey grout in wet rooms.', 'candidate'],
    ['Staging and canary go first.', 'candidate'],
  ])
})
