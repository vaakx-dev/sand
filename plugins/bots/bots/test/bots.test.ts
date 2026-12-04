import {
  botColors,
  botCreate,
  botDelete,
  botFolderCreate,
  botFolderDelete,
  botFolderRemoveWire,
  botFolderRename,
  botList,
  botMove,
  botUpdate,
  freshColor,
  gistEntry,
  helloBotFolders,
  helloBots,
  jobCreate,
  jobReport,
  morningEntry,
} from '@sand/bots/contract'
import type { Message } from '@sand/chats/contract'
import { startSand, type Sand } from '@sand/harness'
import { turnChange } from '@sand/turns-contract/contract'
import { afterEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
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
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }], { home, plugins: ['bots/bots'] })
  return sand
}

test('a bot is created with defaults, listed, updated and deleted along with its folder', async () => {
  const { ask, home, sessions } = await start()
  const bot = await ask(botCreate, { name: 'calendar' })
  expect(bot).toMatchObject({ name: 'calendar', initial: 'C', color: 'gold', computer: 'none', projects: [], status: 'idle' })
  expect(await ask(botList, {})).toEqual([bot])

  const updated = await ask(botUpdate, { bot: bot.id, patch: { color: 'sky', computer: 'pc:laptop', projects: ['veld', 'orchard', 'veld'] } })
  expect(updated).toMatchObject({ color: 'sky', computer: 'pc:laptop', projects: ['veld', 'orchard'] })
  expect(updated.updated).toBeGreaterThanOrEqual(bot.updated)
  await expect(ask(botUpdate, { bot: bot.id, patch: { computer: 'somewhere' as 'own' } })).rejects.toThrow('Invalid input')
  await expect(ask(botUpdate, { bot: bot.id, patch: { computer: 'none' as 'own' } })).rejects.toThrow('Invalid input')
  await expect(ask(botUpdate, { bot: bot.id, patch: { projects: [''] } })).rejects.toThrow('Invalid input')
  expect(await ask(botUpdate, { bot: bot.id, patch: { projects: [] } })).toMatchObject({ projects: [] })

  const folder = join(home, 'bots', bot.id)
  expect(existsSync(folder)).toBe(true)
  expect(await ask(botDelete, { bot: bot.id })).toBe(true)
  expect(existsSync(folder)).toBe(false)
  expect(sessions.open(bot.id)).toBeUndefined()
  expect((await ask(botList, {})).find(listed => listed.id === bot.id)).toBeUndefined()
  expect(await ask(botDelete, { bot: bot.id })).toBe(false)
})

const said = (role: Message['role'], text: string): Message => ({ role, content: [{ type: 'text', text }] })

test("a bot's chat is a bot session in its folder, and its newest line shows on the bot", async () => {
  const { ask, sessions } = await start()
  const first = await ask(botCreate, { name: 'Researcher' })
  const second = await ask(botCreate, { name: 'Errands' })
  const chat = sessions.require(first.id)
  expect(chat).toMatchObject({ kind: 'bot', owner: 'bot', cwd: first.folder, project: null })
  for (const text of ['one', 'two', 'three']) chat.append('message', said('user', text))
  chat.append('message', said('assistant', '**Noted**,\n- all `three`, see [notes](https://example.com).'))

  const listed = await ask(botList, {})
  expect(listed.find(bot => bot.id === first.id)?.last).toMatchObject({ role: 'assistant', text: 'Noted, all three, see notes.' })
  expect(listed.find(bot => bot.id === second.id)?.last).toBeUndefined()
})

test('a bot without a computer takes this PC with its first message and keeps the one it has after that', async () => {
  const { ask, sessions } = await start()
  const unset = await ask(botCreate, { name: 'Errands' })
  const placed = await ask(botCreate, { name: 'Shopper', computer: 'own' })
  const computers = async () => Object.fromEntries((await ask(botList, {})).map(bot => [bot.name, bot.computer]))
  expect(await computers()).toEqual({ Errands: 'none', Shopper: 'own' })

  for (const bot of [unset, placed]) sessions.require(bot.id).append('message', said('user', 'Book a table for two'))
  expect(await computers()).toEqual({ Errands: 'this-pc', Shopper: 'own' })

  await ask(botUpdate, { bot: unset.id, patch: { computer: 'pc:laptop' } })
  sessions.require(unset.id).append('message', said('user', 'Make it three'))
  expect(await computers()).toEqual({ Errands: 'pc:laptop', Shopper: 'own' })
})

test('bots and their chats survive a restart', async () => {
  shared = mkdtempSync(join(tmpdir(), 'sand-bots-'))
  const before = await start(shared)
  const bot = await before.ask(botCreate, { name: 'Calendar', color: 'green' })
  before.sessions.require(bot.id).append('message', said('user', 'Lunch with Ana on Friday'))
  await before.stop()

  const after = await start(shared)
  expect(await after.ask(botList, {})).toEqual([expect.objectContaining({ id: bot.id, color: 'green', last: expect.objectContaining({ text: 'Lunch with Ana on Friday' }) })])
  expect(after.sessions.require(bot.id).messages()).toEqual([said('user', 'Lunch with Ana on Friday')])
})

test('bots move into folders and out again, and deleting a folder puts its bots back at the top level', async () => {
  shared = mkdtempSync(join(tmpdir(), 'sand-bots-'))
  const before = await start(shared)
  const [scout, ledger, admin] = [await before.ask(botCreate, { name: 'Scout' }), await before.ask(botCreate, { name: 'Ledger' }), await before.ask(botCreate, { name: 'Admin' })]
  expect(scout.folderId).toBeNull()
  const projects = await before.ask(botFolderCreate, { name: '  Projects ' })
  const life = await before.ask(botFolderCreate, { name: 'Life' })
  expect(projects.name).toBe('Projects')

  await before.ask(botMove, { bot: scout.id, folder: projects.id })
  await before.ask(botMove, { bot: ledger.id, folder: projects.id })
  await before.ask(botMove, { bot: admin.id, folder: life.id })
  expect((await before.ask(botMove, { bot: scout.id, folder: null })).folderId).toBeNull()
  await before.ask(botMove, { bot: scout.id, folder: projects.id })
  await expect(before.ask(botMove, { bot: scout.id, folder: 'nowhere' })).rejects.toThrow('No bot folder nowhere')
  expect(await before.ask(botFolderRename, { folder: life.id, name: 'Home' })).toMatchObject({ id: life.id, name: 'Home' })
  await before.stop()

  const after = await start(shared)
  expect(after.hello(helloBotFolders)?.map(folder => folder.name)).toEqual(['Projects', 'Home'])
  const removed: string[] = []
  after.hear(botFolderRemoveWire, id => void removed.push(id))
  expect(await after.ask(botFolderDelete, { folder: projects.id })).toBe(true)
  expect(await after.ask(botFolderDelete, { folder: projects.id })).toBe(false)

  const placed = Object.fromEntries((await after.ask(botList, {})).map(bot => [bot.name, bot.folderId]))
  expect(placed).toEqual({ Scout: null, Ledger: null, Admin: life.id })
  expect(removed).toEqual([projects.id])
})

test('a new bot takes a colour no other bot uses, then the least used, and can bring its own id', async () => {
  const { ask } = await start()
  const made = []
  for (const name of ['A', 'B', 'C', 'D', 'E', 'F']) made.push(await ask(botCreate, { name }))
  expect(made.map(bot => bot.color)).toEqual([...botColors])

  await ask(botUpdate, { bot: made[0]!.id, patch: { color: 'sky' } })
  expect((await ask(botCreate, { name: 'G' })).color).toBe('gold')
  expect((await ask(botCreate, { name: 'H', color: 'red' })).color).toBe('red')
  expect(freshColor([{ color: 'gold' }, { color: 'gold' }, { color: 'sky' }])).toBe('orange')

  const id = crypto.randomUUID()
  expect((await ask(botCreate, { id, name: 'Mine' })).id).toBe(id)
  await expect(ask(botCreate, { id, name: 'Again' })).rejects.toThrow('already exists')
})

test('helloBots serves cached summaries and updates them incrementally on bot events', async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [], api: 'anthropic', price: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 } }], {
    plugins: ['bots/bots'],
  })
  const { app, ask, hello, sessions } = sand
  const bot = await ask(botCreate, { name: 'Scout' })
  await ask(botUpdate, { bot: bot.id, patch: { budget: 1 } })

  const initial = hello(helloBots)
  expect(initial).toHaveLength(1)
  expect(hello(helloBots)?.[0]).toBe(initial?.[0])

  const chat = sessions.require(bot.id)
  const reply = chat.append('message', said('assistant', 'Finished scanning the logs.'))
  expect(hello(helloBots)?.[0]?.last).toMatchObject({ entry: reply.id, role: 'assistant', text: 'Finished scanning the logs.' })

  chat.append(gistEntry, { entry: reply.id, text: 'Logs scanned' })
  expect(hello(helloBots)?.[0]?.last?.gist).toBe('Logs scanned')

  chat.append(morningEntry, { lines: [{ job: 'j1', title: 'Watch', status: 'on', text: 'All quiet' }] })
  expect(hello(helloBots)?.[0]?.morning?.lines).toEqual([{ job: 'j1', title: 'Watch', status: 'on', text: 'All quiet' }])

  const job = await ask(jobCreate, { bot: bot.id, title: 'Watch', goal: 'Check alerts', done: 'Clear' })
  await ask(jobReport, { job: job.id, outcome: 'needs', summary: 'One alert', question: 'Restart service?' })
  expect(hello(helloBots)?.[0]?.jobs[0]).toMatchObject({ id: job.id, status: 'needs', ask: { question: 'Restart service?' } })

  chat.append('usage', { id: Bun.randomUUIDv7(), model: 'fake/m', source: 'fake', billing: 'api', usage: { input: 1_250_000, output: 0, cacheRead: 0, cacheWrite: 0 } })
  expect(hello(helloBots)?.[0]).toMatchObject({ spent: 1.25, hold: 'limit' })

  const turn = {
    id: 'turn-1',
    session: bot.id,
    ordinal: 1,
    origin: 'user' as const,
    selection: { source: 'fake', model: 'fake/m', speed: 'normal' as const },
    prompt: 'check',
    step: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    started: Date.now(),
  }
  app.emit(turnChange, { ...turn, status: 'running' })
  expect(hello(helloBots)?.[0]?.status).toBe('working')
  app.emit(turnChange, { ...turn, status: 'completed', ended: Date.now() })
  expect(hello(helloBots)?.[0]?.status).toBe('idle')
})
