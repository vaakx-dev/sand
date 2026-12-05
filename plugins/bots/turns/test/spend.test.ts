import type { Billing, UsageRecord } from '@sand/accounts/contract'
import { botCreate, botList, bots } from '@sand/bots/contract'
import { startSand, type Sand } from '@sand/harness'
import { until } from '@sand/harness/until'
import { orchestrator } from '@sand/orchestrator/contract'
import type { Reply } from '@sand/replay/contract'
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

const HOUR_MS = 3_600_000

const said = (text: string) => [{ type: 'text', text }] satisfies Reply

const start = async (replies: Reply[], { home, options }: { home?: string; options?: Record<string, Record<string, unknown>> } = {}) => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies, api: 'anthropic', price: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 } }], {
    home,
    options,
    plugins: ['bots/bots', 'bots/turns'],
  })
  return sand
}

interface Use {
  input: number
  billing?: Billing
  turn?: string
  at?: number
}

const use = (session: string, { input, billing = 'api', turn, at }: Use) =>
  sand!.sessions
    .require(session)
    .append('usage', { id: Bun.randomUUIDv7(), model: 'fake/m', source: 'fake', billing, usage: { input, output: 0, cacheRead: 0, cacheWrite: 0 } } satisfies UsageRecord, { turn, at })

const byName = async () => Object.fromEntries((await sand!.ask(botList, {})).map(bot => [bot.name, bot]))

const spending = async () => Object.fromEntries((await sand!.ask(botList, {})).map(({ name, spent, spentOwn }) => [name, { spent, spentOwn }]))

const send = (bot: string, prompt: string) => sand!.turns.send(sand!.sessions.require(bot), { prompt, clientRequestId: prompt })

const answered = (bot: string, text: string) =>
  until(async () => (await sand!.ask(botList, {})).find(found => found.id === bot && found.status === 'idle' && found.last?.text === text), { timeoutMs: 10_000 })

test("a Project Lead's spend adds its agents at any depth, the threads it started and its Team Leads, keeps its own apart, and its limit holds its Team Leads too", async () => {
  const { ask, app, home, sessions } = await start([said('Tidied.')])
  const atlas = await ask(botCreate, { name: 'Atlas', projects: ['veld'], budget: 10 })
  const docs = await ask(botCreate, { name: 'Docs', parent: atlas.id })
  const scan = sessions.agent({ parent: atlas.id, cwd: home, title: 'Scan' })
  const read = sessions.agent({ parent: scan.id, cwd: home, title: 'Read' })
  const { thread } = await app.get(orchestrator)!.start({ quick: true, prompt: 'Tidy the notes', origin: 'bot', clientRequestId: 'tidy', from: { owner: 'bot', id: atlas.id } })
  const proofread = sessions.agent({ parent: docs.id, cwd: home, title: 'Proofread' })

  use(atlas.id, { input: 1_000_000 })
  use(scan.id, { input: 500_000 })
  use(read.id, { input: 250_000 })
  use(thread, { input: 125_000 })
  use(docs.id, { input: 1_000_000 })
  use(proofread.id, { input: 500_000 })
  expect(await spending()).toEqual({ Atlas: { spent: 3.375, spentOwn: 1 }, Docs: { spent: 1.5, spentOwn: 1 } })

  use(proofread.id, { input: 7_000_000 })
  const { Atlas, Docs } = await byName()
  expect(Atlas).toMatchObject({ spent: 10.375, hold: 'limit', limit: { reason: 'Reached its $10.00 monthly limit', stops: true } })
  expect(Docs).toMatchObject({ spent: 8.5, hold: 'limit', limit: { reason: 'Its Project Lead Atlas reached its $10.00 monthly limit', stops: true } })
  expect(app.get(bots)!.held(proofread.id)).toBe(true)
})

test('a thread checked before its starting bot is recorded still bills that bot afterwards', async () => {
  const { ask, app } = await start([said('Tidied.')])
  const atlas = await ask(botCreate, { name: 'Atlas' })
  const early = (session: { id: string }) => void app.get(bots)!.held(session.id)
  const { thread } = await app.get(orchestrator)!.start({ quick: true, prompt: 'Tidy the notes', origin: 'bot', clientRequestId: 'tidy', from: { owner: 'bot', id: atlas.id } }, early)

  use(thread, { input: 1_000_000 })
  expect(await spending()).toEqual({ Atlas: { spent: 1, spentOwn: 0 } })
})

test("a Team Lead whose next turn would likely take its Project Lead's team past the lead's limit is held, while the lead's own cheaper turns go on", async () => {
  const { ask } = await start([])
  const atlas = await ask(botCreate, { name: 'Atlas', projects: ['veld'], budget: 5 })
  const docs = await ask(botCreate, { name: 'Docs', parent: atlas.id })
  use(atlas.id, { input: 1_000_000, turn: 'plan' })
  use(docs.id, { input: 2_500_000, turn: 'draft' })

  const { Atlas, Docs } = await byName()
  expect(Atlas).toMatchObject({ spent: 3.5 })
  expect(Atlas?.hold).toBeUndefined()
  expect(Docs).toMatchObject({ hold: 'limit', limit: { reason: 'Its Project Lead Atlas would likely pass its $5.00 monthly limit with the next turn', stops: false } })
})

test('a turn billed to another bot counts toward that bot, from usage before and after the bill, and stays billed after a restart', async () => {
  shared = mkdtempSync(join(tmpdir(), 'sand-bots-'))
  const { ask, app, sessions, turns } = await start([said('Two invoices are due.')], { home: shared })
  const planner = await ask(botCreate, { name: 'Planner' })
  const scout = await ask(botCreate, { name: 'Scout' })
  await send(scout.id, 'What is due?')
  await answered(scout.id, 'Two invoices are due.')
  const [turn] = turns.list(sessions.require(scout.id))

  use(scout.id, { input: 1_000_000, turn: turn!.id })
  expect(await spending()).toEqual({ Planner: { spent: 0, spentOwn: 0 }, Scout: { spent: 1, spentOwn: 1 } })
  app.get(bots)!.billTurn(turn!.id, planner.id)
  use(scout.id, { input: 500_000, turn: turn!.id })
  const billed = { Planner: { spent: 1.5, spentOwn: 0 }, Scout: { spent: 0, spentOwn: 0 } }
  expect(await spending()).toEqual(billed)
  await sand!.stop()

  await start([], { home: shared })
  expect(await spending()).toEqual(billed)
})

test('turn and token caps hold plan usage that costs nothing, count Team Leads against their Project Lead, and clear by themselves when the window passes', async () => {
  const { ask } = await start([said('Back on it.')], { options: { bots: { tokens_per_day: 1_000 } } })
  const atlas = await ask(botCreate, { name: 'Atlas', projects: ['veld'], turnsPerHour: 2 })
  const docs = await ask(botCreate, { name: 'Docs', parent: atlas.id })
  const errands = await ask(botCreate, { name: 'Errands' })
  const ageing = Date.now() - HOUR_MS + 1_500
  use(atlas.id, { input: 10, billing: 'plan', turn: 'outline', at: ageing })
  use(docs.id, { input: 10, billing: 'plan', turn: 'draft', at: ageing })
  use(errands.id, { input: 1_200, billing: 'plan' })

  const capped = await byName()
  expect(capped.Atlas).toMatchObject({ spent: 0, hold: 'limit', limit: { reason: 'Reached its limit of 2 turns an hour', stops: false } })
  expect(capped.Docs).toMatchObject({ hold: 'limit', limit: { reason: 'Its Project Lead Atlas reached its limit of 2 turns an hour', stops: false } })
  expect(capped.Errands).toMatchObject({ hold: 'limit', limit: { reason: 'Reached its limit of 1,000 tokens a day', stops: true } })
  expect(await send(docs.id, 'Draft the intro')).toMatchObject({ disposition: 'queued' })
  expect(sand!.requests('fake')).toHaveLength(0)

  const resumed = await answered(docs.id, 'Back on it.')
  expect(resumed.hold).toBeUndefined()
  expect((await byName()).Atlas?.hold).toBeUndefined()
}, 15_000)
