import { botWatchCreate, botWatchList, botWatchRemove } from '@sand/bot-watches/contract'
import { botCreate, botDelete, botList, botUpdate } from '@sand/bots/contract'
import { type Message, textOf } from '@sand/chats/contract'
import type { Conversation } from '@sand/engine/contract'
import { startSand, type Sand } from '@sand/harness'
import { until } from '@sand/harness/until'
import type { Reply } from '@sand/replay/contract'
import { tools } from '@sand/tools/contract'
import { type Change, watches } from '@sand/watches/contract'
import { afterEach, expect, test } from 'bun:test'
import { z } from 'zod'

let sand: Sand

afterEach(() => sand.stop())

const said = (text: string): Reply => [{ type: 'text', text }]

const emitters = new Map<string, (change: Change) => void>()

const start = async (replies: Reply[]) => {
  sand = await startSand([{ id: 'fake', models: ['b'], replies, api: 'anthropic' }], {
    plugins: ['automation/watches', 'agent/mcp-server', 'bots/bots', 'bots/turns', 'bots/watches'],
    options: { watches: { debounce_ms: 20, retry_ms: 100 } },
  })
  sand.app.get(watches)!.kind({
    name: 'fake',
    label: 'Fake feed',
    description: 'A feed the test changes by hand',
    input: z.object({ feed: z.string() }),
    describe: ({ feed }) => feed,
    start: (_, { id, emit }) => {
      emitters.set(id, emit)
      return { info: { url: `https://hooks.test/${id}` } }
    },
  })
  return sand
}

const asBot = (bot: string): Conversation => ({
  id: bot,
  owner: 'bot',
  cwd: sand.home,
  append() {
    throw new Error('Tests only read this conversation')
  },
  path: () => [],
  entries: () => [],
})

const use = async (bot: string, name: string, input: Record<string, unknown>) => {
  const conversation = asBot(bot)
  const call = { type: 'tool_call', id: `${name}-${Bun.randomUUIDv7()}`, name, input } as const
  const result = await sand.app.get(tools)!.run(call, { cwd: conversation.cwd, signal: new AbortController().signal, conversation, turn: 'test', progress() {}, wait: () => () => {}, messaged: new AbortController().signal })
  const text = textOf(result.content)
  if (result.isError) throw new Error(text)
  return text
}

const userTexts = async (bot: string) =>
  sand.sessions.require(bot).path().flatMap(entry =>
    entry.type === 'message' && (entry.data as Message).role === 'user' ? [textOf((entry.data as Message).content)] : [],
  )

test('a change to what a bot watches wakes it with the change and its instructions', async () => {
  await start([said('Nothing breaks; noted the new release.')])
  const bot = await sand.ask(botCreate, { name: 'Releases' })

  const watch = await sand.ask(botWatchCreate, { bot: bot.id, label: 'Release feed', instructions: 'Tell the user if a release breaks their build', kind: 'fake', input: { feed: 'releases' } })
  expect(watch).toMatchObject({ bot: bot.id, label: 'Release feed', kind: 'fake', kindLabel: 'Fake feed', target: 'releases' })
  await until(async () => (await sand.ask(botWatchList, { bot: bot.id }))[0]?.info?.url === `https://hooks.test/${watch.id}`)

  emitters.get(watch.id)!({ at: Date.now(), from: 'feed', summary: 'Release 2.0 is out', detail: 'It drops Node 18' })
  await until(async () => (await sand.ask(botList, {})).find(listed => listed.id === bot.id)?.last?.text === 'Nothing breaks; noted the new release.')

  const [prompt] = await userTexts(bot.id)
  expect(prompt).toContain('Release feed')
  expect(prompt).toContain('feed: Release 2.0 is out\nIt drops Node 18')
  expect(prompt).toContain('<instructions>\nTell the user if a release breaks their build\n</instructions>')
  await until(async () => (await sand.ask(botWatchList, { bot: bot.id }))[0]?.changed !== undefined)

  expect(await sand.ask(botWatchRemove, { watch: watch.id })).toBe(true)
  expect(await sand.ask(botWatchList, { bot: bot.id })).toEqual([])
})

test('a bot listens through its tools, and its watches go when it does', async () => {
  await start([])
  const bot = await sand.ask(botCreate, { name: 'Docs' })

  expect(await use(bot.id, 'watch_kinds', {})).toContain('- fake (Fake feed): A feed the test changes by hand\n  - feed (string)')
  const made = await use(bot.id, 'watch_create', { label: 'Docs feed', instructions: 'Note what changed in the docs', watch: { kind: 'fake', feed: 'docs' } })
  const [, id = ''] = new RegExp(`^Made watch (\\S+) "Docs feed" for bot ${bot.id}: Fake feed docs\\n`).exec(made) ?? []
  await until(async () => (await use(bot.id, 'watch_list', {})).includes(`\n  url: https://hooks.test/${id}\n`))
  expect(await use(bot.id, 'watch_list', {})).toBe(
    `- ${id} "Docs feed" for bot ${bot.id}: Fake feed docs\n  url: https://hooks.test/${id}\n  Instructions: Note what changed in the docs`,
  )
  expect(await use(bot.id, 'watch_remove', { id })).toBe(`Removed watch ${id}.`)
  expect(await use(bot.id, 'watch_list', {})).toBe('No watches.')

  await use(bot.id, 'watch_create', { label: 'Docs feed', instructions: 'Note what changed in the docs', watch: { kind: 'fake', feed: 'docs' } })
  await sand.ask(botDelete, { bot: bot.id })
  expect(sand.app.get(watches)!.list('bots', bot.id)).toEqual([])
})

const lastText = async (bot: string) => (await sand.ask(botList, {})).find(listed => listed.id === bot)?.last?.text

const gated = () => {
  const opened = Promise.withResolvers<void>()
  sand.tool('gate', () => {
    opened.resolve()
    return new Promise<string>(() => {})
  })
  return opened.promise
}

test('a wake queued behind a busy bot is taken back when the bot is paused, waits with a note, and goes out once it can work again', async () => {
  await start([[{ type: 'call', name: 'gate', input: {} }], said('Caught up on the feed.')])
  const opened = gated()
  const bot = await sand.ask(botCreate, { name: 'Pager' })
  const watch = await sand.ask(botWatchCreate, { bot: bot.id, label: 'Status feed', instructions: 'Tell the user what broke', kind: 'fake', input: { feed: 'status' } })
  const chat = sand.sessions.require(bot.id)
  await sand.turns.send(chat, { prompt: 'Do the long thing', clientRequestId: 'long' })
  await opened

  emitters.get(watch.id)!({ at: Date.now(), from: 'feed', summary: 'API is down' })
  await until(() => sand.turns.pending(chat).some(item => item.priority === 'watch'))
  await sand.ask(botUpdate, { bot: bot.id, patch: { paused: true } })
  await until(async () => (await sand.ask(botWatchList, { bot: bot.id }))[0]?.error === 'Waiting: Pager is paused')
  expect(sand.turns.pending(chat)).toEqual([])

  await sand.ask(botUpdate, { bot: bot.id, patch: { paused: false } })
  await until(async () => (await lastText(bot.id)) === 'Caught up on the feed.')
  expect((await userTexts(bot.id)).at(-1)).toContain('feed: API is down')
  await until(async () => (await sand.ask(botWatchList, { bot: bot.id }))[0]?.error === undefined)
}, 15_000)

test('an interrupted wake keeps its changes for the next one', async () => {
  await start([[{ type: 'call', name: 'gate', input: {} }], said('Saw both.')])
  const opened = gated()
  const bot = await sand.ask(botCreate, { name: 'Pager' })
  const watch = await sand.ask(botWatchCreate, { bot: bot.id, label: 'Status feed', instructions: 'Tell the user what broke', kind: 'fake', input: { feed: 'status' } })
  const chat = sand.sessions.require(bot.id)

  emitters.get(watch.id)!({ at: Date.now(), from: 'feed', summary: 'API is down' })
  await opened
  sand.turns.interrupt(chat)
  await until(() => !sand.turns.current(chat))
  emitters.get(watch.id)!({ at: Date.now(), from: 'feed', summary: 'Database is slow' })

  await until(async () => (await lastText(bot.id)) === 'Saw both.')
  const prompt = (await userTexts(bot.id)).at(-1)
  expect(prompt).toContain('feed: API is down')
  expect(prompt).toContain('feed: Database is slow')
  expect((await sand.ask(botWatchList, { bot: bot.id }))[0]?.error).toBeUndefined()
})

test("two bots can't watch each other's state, a bot-state watch cools down unless told otherwise, and filters must be safe regexes", async () => {
  await start([])
  const harbor = await sand.ask(botCreate, { name: 'Harbor' })
  const tern = await sand.ask(botCreate, { name: 'Tern' })
  const peer = (bot: string, other: string) => ({ bot, label: 'Peer', instructions: 'Note it', kind: 'bot-state', input: { bot: other } })

  expect(await sand.ask(botWatchCreate, peer(harbor.id, tern.id))).toMatchObject({ pace: { cooldownMinutes: 15 } })
  await expect(sand.ask(botWatchCreate, peer(tern.id, harbor.id))).rejects.toThrow('watching it back would wake both in a loop')
  expect(await sand.ask(botWatchCreate, { ...peer(tern.id, harbor.id), kind: 'fake', input: { feed: 'status' } })).toMatchObject({ bot: tern.id })
  expect(await sand.ask(botWatchCreate, { ...peer(harbor.id, tern.id), cooldown_minutes: 2 })).toMatchObject({ pace: { cooldownMinutes: 2 } })

  const feed = { bot: tern.id, label: 'Status feed', instructions: 'Note it', kind: 'fake', input: { feed: 'status' } }
  await expect(sand.ask(botWatchCreate, { ...feed, include: '^(\\w+\\s?)+$' })).rejects.toThrow('Nested repeats')
})

test("a bot can't watch its own state", async () => {
  await start([])
  const bot = await sand.ask(botCreate, { name: 'Pager' })
  const own = { bot: bot.id, label: 'Me', instructions: 'Note it', kind: 'bot-state', input: { bot: bot.id } }
  await expect(sand.ask(botWatchCreate, own)).rejects.toThrow("can't watch its own state")
})
