import type { Billing, UsageRecord } from '@sand/accounts/contract'
import { botCreate, botList, bots } from '@sand/bots/contract'
import { startSand, type Sand } from '@sand/harness'
import { until } from '@sand/harness/until'
import { orchestrator } from '@sand/orchestrator/contract'
import type { Reply } from '@sand/replay/contract'
import { afterEach, expect, test } from 'bun:test'

let sand: Sand | undefined

afterEach(async () => {
  await sand?.stop()
  sand = undefined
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

test("a bot's spend adds its agents at any depth and the threads it started, keeps its own apart, and holds its agents when it reaches its limit", async () => {
  const { ask, app, home, sessions } = await start([said('Tidied.')])
  const atlas = await ask(botCreate, { name: 'Atlas', budget: 10 })
  const scan = sessions.agent({ parent: atlas.id, cwd: home, title: 'Scan' })
  const read = sessions.agent({ parent: scan.id, cwd: home, title: 'Read' })
  const { thread } = await app.get(orchestrator)!.start({ quick: true, prompt: 'Tidy the notes', origin: 'bot', clientRequestId: 'tidy', from: { owner: 'bot', id: atlas.id } })

  use(atlas.id, { input: 1_000_000 })
  use(scan.id, { input: 500_000 })
  use(read.id, { input: 250_000 })
  use(thread, { input: 125_000 })
  expect(await spending()).toEqual({ Atlas: { spent: 1.875, spentOwn: 1 } })

  use(read.id, { input: 9_000_000 })
  const { Atlas } = await byName()
  expect(Atlas).toMatchObject({ spent: 10.875, hold: 'limit', limit: { reason: 'Reached its $10.00 monthly limit', stops: true } })
  expect(app.get(bots)!.held(read.id)).toBe(true)
})

test('a thread checked before its starting bot is recorded still bills that bot afterwards', async () => {
  const { ask, app } = await start([said('Tidied.')])
  const atlas = await ask(botCreate, { name: 'Atlas' })
  const early = (session: { id: string }) => void app.get(bots)!.held(session.id)
  const { thread } = await app.get(orchestrator)!.start({ quick: true, prompt: 'Tidy the notes', origin: 'bot', clientRequestId: 'tidy', from: { owner: 'bot', id: atlas.id } }, early)

  use(thread, { input: 1_000_000 })
  expect(await spending()).toEqual({ Atlas: { spent: 1, spentOwn: 0 } })
})

test('turn and token caps hold plan usage that costs nothing and clear by themselves when the window passes', async () => {
  const { ask } = await start([said('Back on it.')], { options: { bots: { tokens_per_day: 1_000 } } })
  const atlas = await ask(botCreate, { name: 'Atlas', turnsPerHour: 2 })
  const errands = await ask(botCreate, { name: 'Errands' })
  const ageing = Date.now() - HOUR_MS + 1_500
  use(atlas.id, { input: 10, billing: 'plan', turn: 'outline', at: ageing })
  use(atlas.id, { input: 10, billing: 'plan', turn: 'draft', at: ageing })
  use(errands.id, { input: 1_200, billing: 'plan' })

  const capped = await byName()
  expect(capped.Atlas).toMatchObject({ spent: 0, hold: 'limit', limit: { reason: 'Reached its limit of 2 turns an hour', stops: false } })
  expect(capped.Errands).toMatchObject({ hold: 'limit', limit: { reason: 'Reached its limit of 1,000 tokens a day', stops: true } })
  expect(await send(atlas.id, 'Draft the intro')).toMatchObject({ disposition: 'queued' })
  expect(sand!.requests('fake')).toHaveLength(0)

  const resumed = await answered(atlas.id, 'Back on it.')
  expect(resumed.hold).toBeUndefined()
}, 15_000)
