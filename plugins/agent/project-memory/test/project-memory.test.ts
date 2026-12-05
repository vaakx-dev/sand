import { pairPcs, startSand, type Sand } from '@sand/harness'
import { type Entry, memory as memoryService, memoryChange, memoryList, memoryRead, memoryWrite } from '@sand/memory/contract'
import { modelSettings } from '@sand/model/contract'
import type { Source } from '@sand/replay/contract'
import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

let sand: Sand
let others: Sand[] = []
let homes: string[] = []

afterEach(async () => {
  setSystemTime()
  await Promise.all([sand, ...others].map(running => running.stop()))
  await Promise.all(homes.map(home => rm(home, { recursive: true, force: true })))
  others = []
  homes = []
})

const tiles = { space: 'project', id: 'tiles' }

const learned = 'Deploys go through staging first.'

const said = (text: string) => ({ type: 'text', text }) as const

const saving = (text: string) => [{ type: 'call' as const, name: 'memory', input: { command: 'save', kind: 'rule', topic: 'deploys', text } }]

const workProjects = ['tiles', 'garden'].map(project => ({ project, path: resolve('work', project) }))

const start = (replies: Source['replies'] = [], { home, projects = workProjects }: { home?: string; projects?: typeof workProjects } = {}) =>
  startSand([{ id: 'fake', api: 'anthropic', models: ['m'], replies }], {
    plugins: ['agent/memory', 'agent/project-memory'],
    projects,
    ...(home && { home }),
  })

const threadIn = (project: string | null, on = sand) => {
  const session = on.sessions.thread(on.home, { project })
  on.app.get(modelSettings)!.change(session, { model: 'fake/m' })
  return session
}

const bodies = (on = sand) => on.requests('fake').map(body => JSON.parse(body))

const toolsOf = (body: { tools?: { name: string }[] }) => (body.tools ?? []).map(tool => tool.name)

const systemOf = (body: { system: { text: string }[] }) => body.system.map(part => part.text).join('\n')

const textsIn = async (on: Sand) => (await on.ask(memoryList, tiles)).entries.map(entry => entry.text)

const edit = async (on: Sand, change: (text: string) => string) => {
  const { text, etag } = await on.ask(memoryRead, tiles)
  return on.ask(memoryWrite, { ...tiles, text: change(text), etag })
}

const synced = (on: Sand, done: (entries: Entry[]) => boolean) =>
  new Promise<void>(resolve => {
    const stop = on.app.on(memoryChange, (ref, { origin }) => {
      if (ref.id !== tiles.id || origin !== 'sync') return
      void on.ask(memoryList, tiles).then(({ entries }) => done(entries) && resolve(stop()))
    })
  })

const holds = (text: string) => (entries: Entry[]) => entries.some(entry => entry.text === text)

test('threads in a project share its memory; a save mid-chat leaves that chat’s prompt alone and shows in the next thread', async () => {
  sand = await start([saving(learned), [said('Saved.')], [said('Sure.')], [said('Hi.')], [said('Hi.')], [said('Hi.')]])
  const writer = threadIn('tiles')

  await sand.turns.run(writer, 'Remember how deploys go')
  await sand.turns.run(writer, 'Thanks')
  await sand.turns.run(threadIn('tiles'), 'Hello')
  await sand.turns.run(threadIn('garden'), 'Hello')
  await sand.turns.run(threadIn(null), 'Hello')

  const [first, , second, sameProject, otherProject, noProject] = bodies()
  expect(second.system).toEqual(first.system)
  expect(systemOf(second)).not.toContain(learned)
  expect(systemOf(sameProject)).toContain(`- deploys: ${learned} ^`)
  expect(systemOf(otherProject)).not.toContain(learned)
  expect(toolsOf(first)).toContain('memory')
  expect(toolsOf(noProject)).not.toContain('memory')
})

test("a subagent can't write its project's memory, even when it calls the memory tool", async () => {
  sand = await start([saving(learned), [said('Done.')]])
  const parent = threadIn('tiles')
  const subagent = sand.sessions.agent({ parent: parent.id, cwd: sand.home, title: 'Helper', project: 'tiles' })
  sand.app.get(modelSettings)!.change(subagent, { model: 'fake/m' })

  await sand.turns.run(subagent, 'Remember how deploys go')

  expect(toolsOf(bodies()[0])).not.toContain('memory')
  expect(await textsIn(sand)).toEqual([])
})

test('what the user edits on one PC is what a thread on another PC sees, and what that thread saves comes back', async () => {
  const fromThread = 'Staging lives at staging.tiles.test.'
  sand = await start()
  const box = await start([saving(fromThread), [said('Saved.')]])
  others.push(box)
  pairPcs(sand, box)

  const reachedBox = synced(box, holds(learned))
  await edit(sand, () => `- deploys: ${learned}`)
  await reachedBox

  const cameHome = synced(sand, holds(fromThread))
  await box.turns.run(threadIn('tiles', box), 'Remember where staging is')
  await cameHome

  expect(systemOf(bodies(box)[0])).toContain(`- deploys: ${learned} ^`)
  expect(await textsIn(sand)).toEqual([learned, fromThread])
})

test('while the PCs are apart each keeps its own edits, and on reconnect they merge entry by entry, the later edit of one entry winning', async () => {
  sand = await start()
  const box = await start()
  others.push(box)
  const { toBox, toHome } = pairPcs(sand, box)
  const shared = synced(box, holds('Draft.'))
  await edit(sand, () => '- deploys: Draft.')
  await shared
  toBox.drop()
  toHome.drop()

  const apart = Date.now() + 60_000
  setSystemTime(apart)
  await edit(sand, text => `${text.replace('Draft.', 'Older edit from home.')}\n- nightly: Staging resets nightly.`)
  setSystemTime(apart + 1000)
  await edit(box, text => `${text.replace('Draft.', learned)}\n- people: Ana owns the release calendar.`)
  setSystemTime()

  const merged = Promise.all([sand, box].map(pc => synced(pc, entries => entries.length === 3)))
  toHome.open()
  toBox.open()
  await merged

  const expected = [learned, 'Staging resets nightly.', 'Ana owns the release calendar.'].toSorted()
  expect((await textsIn(sand)).toSorted()).toEqual(expected)
  expect((await textsIn(box)).toSorted()).toEqual(expected)
})

test('project memory kept in Markdown files becomes entries once, the same entries on every PC, and the files are set aside unchanged', async () => {
  const legacy = async () => {
    const home = await mkdtemp(join(tmpdir(), 'sand-legacy-'))
    homes.push(home)
    const folder = join(home, 'project-memory', 'tiles')
    await mkdir(join(folder, 'notes'), { recursive: true })
    await writeFile(join(folder, 'memory.md'), `## Deploys\n\n- ${learned}\n- Never on Fridays.`)
    await writeFile(join(folder, 'notes', 'kiln.md'), '# Kiln\n\nThe kiln log rotates at midnight.')
    await writeFile(join(folder, 'versions.json'), '{}')
    return home
  }
  const [home, boxHome] = await Promise.all([legacy(), legacy()])
  sand = await start([], { home })
  const box = await start([], { home: boxHome })
  others.push(box)
  const listed = (await sand.ask(memoryList, tiles)).entries
  expect(listed.map(entry => [entry.kind, entry.topic, entry.text, entry.status])).toEqual([
    ['rule', 'deploys', learned, 'active'],
    ['rule', 'deploys', 'Never on Fridays.', 'active'],
    ['observation', 'kiln', 'The kiln log rotates at midnight.', 'active'],
  ])
  expect((await box.ask(memoryList, tiles)).entries.map(entry => entry.id)).toEqual(listed.map(entry => entry.id))
  const folder = join(home, 'project-memory', 'tiles')
  expect(existsSync(join(folder, 'memory.md'))).toBe(false)
  expect(await Bun.file(join(folder, 'migrated', 'memory.md')).text()).toBe(`## Deploys\n\n- ${learned}\n- Never on Fridays.`)
  expect(await Bun.file(join(folder, 'migrated', 'notes', 'kiln.md')).text()).toBe('# Kiln\n\nThe kiln log rotates at midnight.')
})

test('an entry tied to a project file follows that file in each PC’s own copy of the project', async () => {
  const copyOn = async () => {
    const folder = await mkdtemp(join(tmpdir(), 'sand-tiles-'))
    homes.push(folder)
    await writeFile(join(folder, 'schema.sql'), 'create table tiles (id text);')
    return folder
  }
  const startIn = (folder: string, replies: Source['replies'] = []) => start(replies, { projects: [{ project: 'tiles', path: folder }] })
  const pointer = 'The tile tables are defined in schema.sql.'
  const [here, there] = await Promise.all([copyOn(), copyOn()])
  const save = [{ type: 'call' as const, name: 'memory', input: { command: 'save', kind: 'pointer', topic: 'schema', text: pointer, file: join(here, 'schema.sql') } }]
  sand = await startIn(here, [save, [said('Saved.')]])
  const box = await startIn(there)
  others.push(box)
  pairPcs(sand, box)

  const reachedBox = synced(box, holds(pointer))
  await sand.turns.run(threadIn('tiles'), 'Remember where the schema is')
  await reachedBox
  await writeFile(join(here, 'schema.sql'), 'create table tiles (id text, color text);')

  const statusOn = async (on: Sand) => (await on.ask(memoryList, tiles)).entries.map(entry => [entry.trigger?.path, entry.status])
  expect(await statusOn(sand)).toEqual([['schema.sql', 'stale']])
  expect(await statusOn(box)).toEqual([['schema.sql', 'active']])
})

test('project lead sessions resolve to their project memory space', async () => {
  sand = await start()
  const lead = sand.sessions.project('tiles-lead', 'tiles', sand.home)
  const subagent = sand.sessions.agent({ parent: lead.id, cwd: sand.home, title: 'Worker', project: 'tiles' })
  const memory = sand.app.get(memoryService)!

  expect(memory.of(lead)).toEqual(tiles)
  expect(memory.of(subagent)).toEqual(tiles)
})
