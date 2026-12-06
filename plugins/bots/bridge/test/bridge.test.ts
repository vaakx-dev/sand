import { botCreate } from '@sand/bots/contract'
import { botSubagents, type BotReplyEntry } from '@sand/bot-bridge/contract'
import { orchestrator, threadList } from '@sand/orchestrator/contract'
import { type Entry, type Message, type Session, textOf, type UserContent } from '@sand/chats/contract'
import { startSand, type Sand } from '@sand/harness'
import { modelSettings } from '@sand/model/contract'
import type { Reply } from '@sand/replay/contract'
import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let sand: Sand
let folder: string

afterEach(async () => {
  await sand.stop()
  rmSync(folder, { recursive: true, force: true })
})

const said = (text: string): Reply => [{ type: 'text', text }]

const start = async (thread: Reply[], bot: Reply[]) => {
  folder = mkdtempSync(join(tmpdir(), 'sand-project-'))
  sand = await startSand(
    [
      { id: 'fake', models: ['t'], replies: thread, api: 'anthropic' },
      { id: 'zbot', models: ['b'], replies: bot, api: 'anthropic' },
    ],
    {
      plugins: ['core/watch', 'agent/subagents', 'agent/context', 'bots/bots', 'bots/turns', 'bots/bridge'],
      projects: [{ project: 'p1', path: folder }],
    },
  )
  return sand
}

const createBot = async (name: string) => {
  const bot = await sand.ask(botCreate, { name })
  sand.app.get(modelSettings)!.change(sand.sessions.require(bot.id), { model: 'zbot/b' })
  return bot
}

const chatOf = (bot: string) => sand.sessions.require(bot)

const replied = async (bot: string, turn: string) => {
  await sand.turns.wait(turn, 'end')
  return sand.turns.reply(chatOf(bot), turn)
}

const userMessages = (entries: Entry[]) =>
  entries.flatMap(entry => (entry.type === 'message' && (entry.data as Message).role === 'user' ? [entry.data as Message] : []))

const mentioning = (bot: string, before: string, after: string): UserContent[] => [
  { type: 'text', text: `${before}[Calendar](sand-context://v1/bot/m1)${after}` },
  { type: 'context', records: [{ v: 1, id: 'm1', kind: 'bot', label: 'Calendar', data: { id: bot } }] },
]

const sendAndSettle = async (thread: Session, prompt: UserContent[]) => {
  const sent = await sand.turns.send(thread, { prompt, clientRequestId: Bun.randomUUIDv7() })
  if (sent.disposition !== 'started') throw new Error('The message did not start a turn')
  await sand.turns.wait(sent.turn, 'end')
}

const cardAt = async (thread: Session, index: number) => {
  for (let tries = 0; tries < 300; tries++) {
    const found = thread.path().filter(entry => entry.type === 'bot-reply')[index]
    if (found) return found.data as BotReplyEntry
    await Bun.sleep(10)
  }
  throw new Error(`No bot reply card ${index}`)
}

const lastReply = (thread: Session) => {
  const message = thread.latest('message')?.data as Message
  return message.role === 'assistant' ? textOf(message.content) : undefined
}

const seenIn = (request: string) =>
  (JSON.parse(request).messages as { content: { text?: string }[] }[]).flatMap(message => message.content.map(block => block.text ?? '')).join('\n')

const botTexts = (bot: string) => userMessages(chatOf(bot).path()).map(message => textOf(message.content))

const noticeFor = async (bot: string) => {
  for (let tries = 0; tries < 300; tries++) {
    const found = botTexts(bot).find(text => text.startsWith('<task-notification>'))
    if (found) return found
    await Bun.sleep(10)
  }
  throw new Error('Nothing came back')
}

test('an @ mention hands the message to the bot and shows its reply as a card', async () => {
  await start([[], [], said('README fixed.')], [said('Noted.'), said('Booked.')])
  const bot = await createBot('Calendar')
  const thread = sand.chat('fake/t')

  await sendAndSettle(thread, mentioning(bot.id, '', ' note the dentist'))
  const first = await cardAt(thread, 0)
  expect(await replied(bot.id, first.turn!)).toBe('Noted.')
  expect(seenIn(sand.requests('fake')[0]!)).toContain('if nothing is, end your turn without writing anything')
  expect(lastReply(thread)).toBe('')

  await sendAndSettle(thread, mentioning(bot.id, '', ' book Friday, and fix the README'))
  expect(lastReply(thread)).toBe('README fixed.')
  expect(seenIn(sand.requests('fake')[2]!)).toContain('Calendar replied to the user:\n\nNoted.')
  const second = await cardAt(thread, 1)
  expect(await replied(bot.id, second.turn!)).toBe('Booked.')
})

test("a bot's subagent works in the bot's folder, reports back to the bot, and lists as the bot's subagent", async () => {
  await start([said('Found three.')], [])
  const bot = await createBot('Scout')
  const sent = await sand.app.get(orchestrator)!.start({
    prompt: 'Count the files',
    cwd: bot.folder,
    origin: 'agent',
    clientRequestId: 'agent-call',
    from: { owner: 'bot', id: bot.id },
    subagent: { call: 'agent-call', limits: { depth: 1 } },
  })

  const child = sand.sessions.require(sent.thread)
  expect(child).toMatchObject({ kind: 'agent', parent: bot.id, cwd: bot.folder })
  const notice = await noticeFor(bot.id)
  expect(notice).toContain(`<thread>${child.id}</thread>`)
  expect(notice).toContain('Found three.')
  expect(await sand.ask(threadList, { bot: bot.id })).toEqual([expect.objectContaining({ thread: child.id })])
  expect(await sand.ask(botSubagents, {})).toEqual({ [child.id]: bot.id })
  expect(await sand.ask(threadList, {})).toEqual([])
})
