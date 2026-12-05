import { startSand, type Sand } from '@sand/harness'
import { type Entry, memory as memoryService, memoryAct, memoryChangeWire, memoryHealth, memoryList, memoryPut, memoryRead, memoryWrite } from '@sand/memory/contract'
import { modelSettings } from '@sand/model/contract'
import type { Source } from '@sand/replay/contract'
import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

let sand: Sand
let seededHome: string | undefined

afterEach(async () => {
  setSystemTime()
  await sand.stop()
  if (seededHome) await rm(seededHome, { recursive: true, force: true })
  seededHome = undefined
})

const DAY_MS = 86_400_000

const tiles = { space: 'project', id: 'tiles' }

const garden = { space: 'project', id: 'garden' }

const memory = () => sand.app.get(memoryService)!

const said = (text: string) => ({ type: 'text', text }) as const

const saving = (input: Record<string, unknown>) => [{ type: 'call' as const, name: 'memory', input: { command: 'save', ...input } }]

const start = (replies: Source['replies'] = [], home?: string) =>
  startSand([{ id: 'fake', api: 'anthropic', models: ['m'], replies }], {
    home,
    plugins: ['agent/memory', 'agent/project-memory'],
    projects: [{ project: 'tiles', path: resolve('work', 'tiles') }],
  })

const thread = () => {
  const session = sand.sessions.thread(sand.home, { project: 'tiles' })
  sand.app.get(modelSettings)!.change(session, { model: 'fake/m' })
  return session
}

const bodies = () => sand.requests('fake').map(body => JSON.parse(body))

const systemOf = (body: { system: { text: string }[] }) => body.system.map(part => part.text).join('\n')

const memoryBlockOf = (system: string) => system.slice(system.indexOf('## Project memory'), system.indexOf('</memory>') + '</memory>'.length)

const listed = async () => (await sand.ask(memoryList, tiles)).entries

const withText = (entries: Entry[], text: string) => entries.find(entry => entry.text === text)

const writeDoc = async (text: string, ref = tiles) => sand.ask(memoryWrite, { ...ref, text, etag: (await sand.ask(memoryRead, ref)).etag })

const textsOf = async (ref: { space: string; id: string }) => (await sand.ask(memoryList, ref)).entries.map(entry => entry.text)

const withoutLine = async (text: string) => writeDoc((await sand.ask(memoryRead, tiles)).text.split('\n').filter(line => !line.includes(text)).join('\n'))

test('the user edits memory as Markdown: entries keep their ids across edits, removed lines retire, and an edit from an old read is refused', async () => {
  sand = await start()
  const first = await writeDoc('## Rules\n\n- deploys: Staging goes first.\n- reviews: Two people review schema changes.\n\n## Pointers\n\n- runbook: The rollback steps are in docs/rollback.md.')
  const before = await listed()
  const staging = withText(before, 'Staging goes first.')!

  const edited = first.text.replace('Staging goes first.', 'Staging goes first, always.').replace(/- reviews:.*\n/, '') + '\n- ci: The phone suite runs on every push.'
  await sand.ask(memoryWrite, { ...tiles, text: edited, etag: first.etag })

  const after = await listed()
  expect(after.map(entry => [entry.kind, entry.topic, entry.text])).toEqual([
    ['rule', 'deploys', 'Staging goes first, always.'],
    ['pointer', 'runbook', 'The rollback steps are in docs/rollback.md.'],
    ['pointer', 'ci', 'The phone suite runs on every push.'],
  ])
  expect(withText(after, 'Staging goes first, always.')!.id).toBe(staging.id)
  expect((await sand.ask(memoryRead, tiles)).text).toContain(`- deploys: Staging goes first, always. ^${staging.id}`)
  await expect(sand.ask(memoryWrite, { ...tiles, text: '', etag: first.etag })).rejects.toThrow('Memory changed while you were editing')
  expect(await listed()).toHaveLength(3)
})

test('an older memory.md and its notes become entries when sand starts, and the old files move into migrated', async () => {
  const home = (seededHome = await mkdtemp(join(tmpdir(), 'memory-upgrade-')))
  const legacy = join(home, 'project-memory', 'tiles')
  await mkdir(join(legacy, 'notes'), { recursive: true })
  await writeFile(join(legacy, 'memory.md'), '# Tiles\n\n- Staging goes first.\n\n## Decisions\n\n- grout: Use grey grout in wet rooms.\n')
  await writeFile(join(legacy, 'notes', 'kiln.md'), 'The kiln log rotates at midnight.\n')
  await mkdir(join(legacy, 'migrated'))
  await writeFile(join(legacy, 'migrated', 'memory.md'), 'An earlier copy.')
  sand = await start([], home)

  expect((await listed()).map(entry => [entry.kind, entry.topic, entry.text, entry.status])).toEqual([
    ['rule', 'tiles', 'Staging goes first.', 'active'],
    ['decision', 'grout', 'Use grey grout in wet rooms.', 'active'],
    ['observation', 'kiln', 'The kiln log rotates at midnight.', 'active'],
  ])
  expect(await Bun.file(join(legacy, 'memory.md')).exists()).toBe(false)
  expect(await Bun.file(join(legacy, 'migrated', 'memory.md')).text()).toBe('An earlier copy.')
  expect(await Bun.file(join(legacy, 'migrated-2', 'memory.md')).text()).toContain('Staging goes first.')
  expect(await Bun.file(join(legacy, 'migrated-2', 'notes', 'kiln.md')).exists()).toBe(true)

  await sand.stop()
  sand = await start([], home)
  expect(await listed()).toHaveLength(3)
})

test('the memory tool keeps one decision per topic, flags an opposite rule, refuses task steering, and makes an observation lasting only when a second task saves it', async () => {
  const flaky = { kind: 'observation', topic: 'ci', text: 'The phone tests flake when the runner is busy.' }
  sand = await start([
    saving({ kind: 'decision', topic: 'storage', text: 'Keep state in SQLite.' }),
    saving({ kind: 'decision', topic: 'storage', text: 'Keep state in plain JSON files.' }),
    saving({ kind: 'rule', topic: 'deploys', text: 'Deploy on Fridays.' }),
    saving({ kind: 'rule', topic: 'deploys', text: 'Never deploy on Fridays.' }),
    saving(flaky),
    saving({ kind: 'rule', topic: 'buttons', text: 'Rename the save button in this PR.' }),
    [said('Saved.')],
    saving(flaky),
    [said('Noted.')],
  ])
  const session = thread()

  await sand.turns.run(session, 'Set things up')
  const afterFirstTask = withText(await listed(), flaky.text)!
  await sand.turns.run(session, 'The phone tests flaked again')

  const entries = await listed()
  const sqlite = withText(entries, 'Keep state in SQLite.')
  const json = withText(entries, 'Keep state in plain JSON files.')!
  const fridays = withText(entries, 'Deploy on Fridays.')!
  const never = withText(entries, 'Never deploy on Fridays.')!
  expect(sqlite).toBeUndefined()
  expect(json).toMatchObject({ status: 'active', supersedes: expect.any(String) })
  expect(fridays.status).toBe('active')
  expect(never).toMatchObject({ status: 'candidate', conflicts: fridays.id })
  expect(afterFirstTask.status).toBe('candidate')
  expect(withText(entries, flaky.text)!.status).toBe('active')
  expect(entries.some(entry => entry.text.includes('save button'))).toBe(false)
  expect(JSON.stringify(bodies()[6].messages.at(-1))).toContain('reads as steering for the current task')
})

test('keep confirms a flagged entry and retires its rival; undo puts both back', async () => {
  sand = await start()
  await writeDoc('## Rules\n\n- deploys: Deploy on Fridays.\n- deploys: Never deploy on Fridays.')
  const flagged = (await listed()).find(entry => entry.conflicts)!
  const rival = flagged.conflicts!

  const kept = await sand.ask(memoryAct, { ...tiles, entry: flagged.id, action: 'keep' })
  expect(kept.entries.map(entry => [entry.text, entry.conflicts, entry.supersedes])).toEqual([['Never deploy on Fridays.', null, rival]])

  const undone = await sand.ask(memoryAct, { ...tiles, entry: flagged.id, action: 'undo' })
  expect(undone.entries.map(entry => [entry.text, entry.status, entry.conflicts])).toEqual([
    ['Deploy on Fridays.', 'active', null],
    ['Never deploy on Fridays.', 'active', rival],
  ])
  expect(undone.health).toMatchObject({ active: 2, conflicts: 1 })
})

test('the weekly tidy fades unconfirmed candidates, marks entries stale when their time runs out or their file changes, and recheck makes them current', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'memory-trigger-'))
  const schema = join(folder, 'schema.sql')
  await writeFile(schema, 'create table tiles (id text);')
  sand = await start([
    saving({ kind: 'pointer', topic: 'schema', text: 'The tile tables are defined in schema.sql.', file: schema }),
    saving({ kind: 'rule', topic: 'tokens', text: 'Rotate the deploy token every month.', ttl_days: 30 }),
    saving({ kind: 'observation', topic: 'ci', text: 'Builds slow down when the cache is cold.' }),
    [said('Saved.')],
  ])
  const memory = sand.app.get(memoryService)!
  expect(await memory.tidy()).toBeUndefined()

  await sand.turns.run(thread(), 'Remember the schema and token rules')
  await writeFile(schema, 'create table tiles (id text, color text);')
  setSystemTime(Date.now() + 31 * DAY_MS)
  const tidied = await memory.tidy()

  const entries = await listed()
  const pointer = withText(entries, 'The tile tables are defined in schema.sql.')!
  expect(tidied).toMatchObject({ faded: 1, staled: 2, flagged: 0 })
  expect(entries.map(entry => [entry.topic, entry.status])).toEqual([
    ['tokens', 'stale'],
    ['schema', 'stale'],
  ])
  expect((await sand.ask(memoryRead, tiles)).text).toContain('The tile tables are defined in schema.sql. _(stale, verified 31d ago)_')

  const rechecked = await sand.ask(memoryAct, { ...tiles, entry: pointer.id, action: 'recheck' })
  expect(withText(rechecked.entries, pointer.text)!.status).toBe('active')
  expect(rechecked.health).toMatchObject({ active: 1, stale: 1, candidate: 0 })
  await memory.tidy()
  expect(withText(await listed(), pointer.text)!.status).toBe('active')
  await rm(folder, { recursive: true, force: true })
})

test('entries show stale as soon as their time runs out or their file changes, before any tidy, and health for many memories comes in one call, null for a memory that is unknown', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'memory-trigger-'))
  const schema = join(folder, 'schema.sql')
  await writeFile(schema, 'create table tiles (id text);')
  sand = await start([
    saving({ kind: 'pointer', topic: 'schema', text: 'The tile tables are defined in schema.sql.', file: schema }),
    saving({ kind: 'rule', topic: 'tokens', text: 'Rotate the deploy token every week.', ttl_days: 7 }),
    saving({ kind: 'rule', topic: 'reviews', text: 'Two people review schema changes.' }),
    [said('Saved.')],
  ])
  await sand.turns.run(thread(), 'Remember the schema, token and review rules')
  const garden = { space: 'project', id: 'garden' }
  await sand.ask(memoryWrite, { ...garden, text: '- soil: Test the soil each spring.', etag: (await sand.ask(memoryRead, garden)).etag })

  await writeFile(schema, 'create table tiles (id text, color text);')
  setSystemTime(Date.now() + 8 * DAY_MS)

  const { entries, health } = await sand.ask(memoryList, tiles)
  expect(entries.map(entry => [entry.topic, entry.status])).toEqual([
    ['tokens', 'stale'],
    ['reviews', 'active'],
    ['schema', 'stale'],
  ])
  expect(health).toMatchObject({ active: 1, stale: 2 })
  const nowhere = { space: 'project', id: '../nowhere' }
  expect(await sand.ask(memoryHealth, { refs: [tiles, nowhere, garden] })).toEqual([
    { ref: tiles, health: { active: 1, candidate: 0, stale: 2, conflicts: 0, consolidate: false } },
    { ref: nowhere, health: null },
    { ref: garden, health: { active: 1, candidate: 0, stale: 0, conflicts: 0, consolidate: false } },
  ])
  await rm(folder, { recursive: true, force: true })
})

test('the prompt holds rules and decisions first within its budget, leaves candidates out, and search finds what it leaves out', async () => {
  const rules = Array.from({ length: 60 }, (_, index) => `- rule-${index}: Tile ${index} keeps its grout lines within ${index} millimetres of the template.`)
  const pointers = Array.from({ length: 60 }, (_, index) => `- place-${index}: The swatch for tile ${index} lives in the shared drive under swatches/${index}.`)
  const lookup = [{ type: 'call' as const, name: 'memory', input: { command: 'search', query: 'swatch tile 59' } }]
  sand = await start([saving({ kind: 'observation', topic: 'ci', text: 'The kiln log rotates at midnight.' }), lookup, [said('Found it.')], [said('Hi.')]])
  await writeDoc(`## Rules\n\n${rules.join('\n')}\n\n## Pointers\n\n${pointers.join('\n')}`)
  const session = thread()

  await sand.turns.run(session, 'Where is the swatch for tile 59?')
  await sand.turns.run(thread(), 'Hello')

  const [first, , found, fresh] = bodies()
  const block = memoryBlockOf(systemOf(first))
  expect(block.length).toBeLessThanOrEqual(10_000)
  expect(block).toContain('Tile 59 keeps its grout lines')
  expect(block.indexOf('Rules:')).toBeLessThan(block.indexOf('Pointers:'))
  expect(block).not.toContain('swatches/59')
  expect(block).toMatch(/\d+ more entries are not shown: search memory for them\./)
  expect(block).toContain('over its 8,000 character budget')
  expect(JSON.stringify(found.messages.at(-1))).toContain('The swatch for tile 59 lives in the shared drive under swatches/59.')
  expect(memoryBlockOf(systemOf(fresh))).toContain('1 candidate waits to recur')
  expect(memoryBlockOf(systemOf(fresh))).not.toContain('kiln')
})

test("an edit from elsewhere briefs the chat again on its next step, while the chat's own save waits for its next brief", async () => {
  sand = await start([saving({ kind: 'rule', topic: 'deploys', text: 'Deploys go through staging first.' }), [said('Saved.')], [said('Sure.')], [said('Got it.')]])
  const session = thread()

  await sand.turns.run(session, 'Remember how deploys go')
  await sand.turns.run(session, 'Thanks')
  await writeDoc(`${(await sand.ask(memoryRead, tiles)).text}\n- people: Ana owns the release calendar.`)
  await sand.turns.run(session, 'Who owns releases?')

  const [first, , second, third] = bodies()
  expect(second.system).toEqual(first.system)
  expect(systemOf(third)).toContain('Deploys go through staging first.')
  expect(systemOf(third)).toContain('Ana owns the release calendar.')
})

test('compaction leaves out decisions that memory has replaced', async () => {
  const overflow = { type: 'error', message: 'prompt is too long' } as const
  sand = await start([
    saving({ kind: 'decision', topic: 'grout', text: 'Use white grout everywhere.' }),
    saving({ kind: 'decision', topic: 'grout', text: 'Use grey grout in wet rooms.' }),
    [said('Saved.')],
    [overflow],
    [said('## Working on\n- Grout choices')],
    [said('Done.')],
  ])
  const session = thread()

  await sand.turns.run(session, 'Decide the grout')
  await sand.turns.run(session, 'Carry on')

  const summarizing = bodies().find(body => JSON.stringify(body).includes('These decisions were replaced'))
  expect(JSON.stringify(summarizing)).toContain('- Use white grout everywhere. (now: Use grey grout in wet rooms.)')
})

test('undo takes back a change only for the entries it was the last change of, and never reaches into another memory', async () => {
  sand = await start()
  await writeDoc('- deploys: Staging goes first.\n- reviews: Two people review schema changes.')
  await writeDoc((await sand.ask(memoryRead, tiles)).text.replace('Two people', 'Three people'))
  const staging = withText(await listed(), 'Staging goes first.')!

  await memory().merge(garden, [{ ...staging, text: 'Water the beds at dawn.' }])
  await sand.ask(memoryAct, { ...garden, entry: staging.id, action: 'undo' })
  expect(await textsOf(garden)).toEqual([])
  expect(await textsOf(tiles)).toEqual(['Staging goes first.', 'Three people review schema changes.'])

  await sand.ask(memoryAct, { ...tiles, entry: staging.id, action: 'undo' })
  expect(await textsOf(tiles)).toEqual(['Three people review schema changes.'])
})

test('retired entries are deleted for good a month after they retire, and a PC that still offers one cannot bring it back', async () => {
  sand = await start()
  await writeDoc('- deploys: Staging goes first.\n- ci: Builds run nightly.')
  const staging = withText(await listed(), 'Staging goes first.')!
  const ci = withText(await listed(), 'Builds run nightly.')!
  await withoutLine('Staging goes first.')

  setSystemTime(Date.now() + 29 * DAY_MS)
  expect(await memory().tidy()).toBeUndefined()
  setSystemTime(Date.now() + 2 * DAY_MS)
  expect(await memory().tidy()).toMatchObject({ purged: 1 })

  expect(Object.keys((await memory().versions('project')).tiles!)).toEqual([ci.id])
  await memory().merge(tiles, [staging])
  expect(await textsOf(tiles)).toEqual(['Builds run nightly.'])
  await expect(sand.ask(memoryAct, { ...tiles, entry: staging.id, action: 'undo' })).rejects.toThrow('Nothing to undo')
})

test('an entry with blank lines inside reads back as one entry, and saving the Markdown unchanged changes nothing', async () => {
  sand = await start([saving({ kind: 'pointer', topic: 'runbook', text: 'Rollback steps:\n\n1. Stop the deploy.\n2. Restore the snapshot.' }), [said('Saved.')]])
  await sand.turns.run(thread(), 'Remember the rollback steps')
  await writeDoc(`${(await sand.ask(memoryRead, tiles)).text}\n\n## Rules\n\n- deploys: Staging goes first.\n\n  Production follows a day later.\n- reviews: Two people review schema changes.`)

  const before = await sand.ask(memoryRead, tiles)
  const after = await sand.ask(memoryWrite, { ...tiles, text: before.text, etag: before.etag })

  expect(after).toEqual(before)
  expect(await textsOf(tiles)).toEqual([
    'Staging goes first.\n\nProduction follows a day later.',
    'Two people review schema changes.',
    'Rollback steps:\n\n1. Stop the deploy.\n2. Restore the snapshot.',
  ])
})

test('an entry too long for the prompt is left out without hiding the shorter entries after it', async () => {
  sand = await start([[said('Hi.')]])
  await writeDoc(`- alpha: Staging goes first.\n- huge: ${'Tile notes. '.repeat(900)}\n- omega: Two people review schema changes.`)
  await sand.turns.run(thread(), 'Hello')

  const block = memoryBlockOf(systemOf(bodies()[0]))
  expect(block).toContain('Staging goes first.')
  expect(block).toContain('Two people review schema changes.')
  expect(block).toContain('1 more entry is not shown')
})

test('the memory tool refuses task steering in the topic too, but keeps a lasting fact that mentions today', async () => {
  sand = await start([
    saving({ kind: 'rule', topic: 'this pr', text: 'Buttons use sentence case.' }),
    saving({ kind: 'pointer', topic: 'dashboard', text: "The dashboard's Today view lists overdue tile orders." }),
    [said('Done.')],
  ])
  await sand.turns.run(thread(), 'Remember these')

  expect(JSON.stringify(bodies()[1].messages.at(-1))).toContain('reads as steering for the current task')
  expect(await textsOf(tiles)).toEqual(["The dashboard's Today view lists overdue tile orders."])
})

test('memoryPut creates and edits active typed entries, broadcasts changes, and supports undo', async () => {
  sand = await start()
  const changes: { space: string; id: string; etag: string }[] = []
  const seen = (count: number) =>
    new Promise<void>(resolve => {
      const stop = sand.hear(memoryChangeWire, ([ref, doc]) => {
        changes.push({ ...ref, etag: doc.etag })
        if (changes.length >= count) {
          stop()
          resolve()
        }
      })
    })
  const twoChanges = seen(2)

  const created = await sand.ask(memoryPut, {
    ref: tiles,
    kind: 'rule',
    topic: 'Deploys',
    text: 'Staging goes first.',
  })
  expect(created.entry).toMatchObject({ kind: 'rule', topic: 'deploys', text: 'Staging goes first.', status: 'active', source: 'user' })
  expect(created.entries).toHaveLength(1)
  expect(created.health).toMatchObject({ active: 1, candidate: 0, stale: 0, conflicts: 0 })

  const edited = await sand.ask(memoryPut, {
    ref: tiles,
    id: created.entry.id,
    kind: 'decision',
    topic: 'deploys',
    text: 'Always deploy staging before production.',
  })
  expect(edited.entry.id).toBe(created.entry.id)
  expect(edited.entry.created).toBe(created.entry.created)
  expect(edited.entry).toMatchObject({ kind: 'decision', topic: 'deploys', text: 'Always deploy staging before production.', status: 'active' })
  expect(edited.etag).not.toBe(created.etag)
  await twoChanges
  expect(changes).toEqual([
    { ...tiles, etag: created.etag },
    { ...tiles, etag: edited.etag },
  ])

  await expect(sand.ask(memoryPut, { ref: tiles, id: '00000000', kind: 'rule', topic: 'missing', text: 'Nope.' })).rejects.toThrow('No entry 00000000 in memory')

  const undone = await sand.ask(memoryAct, { ...tiles, entry: created.entry.id, action: 'undo' })
  expect(undone.entries.map(entry => [entry.kind, entry.text])).toEqual([['rule', 'Staging goes first.']])
})

test('manual user threads write directly as active to project memory even when a keeper is registered', async () => {
  sand = await start([saving({ kind: 'rule', topic: 'deploys', text: 'Staging goes first.' }), [said('Saved.')]])
  memory().keepers(ref => (ref.space === 'project' && ref.id === 'tiles' ? [{ space: 'lead', id: 'tiles-lead' }] : []))

  await sand.turns.run(thread(), 'Remember how deploys go')

  const entries = await listed()
  expect(entries).toHaveLength(1)
  expect(entries[0]).toMatchObject({ kind: 'rule', topic: 'deploys', text: 'Staging goes first.', status: 'active' })
})
