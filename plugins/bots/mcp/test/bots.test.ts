import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { McpServer } from '@modelcontextprotocol/server'
import { botCreate, botList, botUpdate, changeEntry, jobCreate } from '@sand/bots/contract'
import { type Moment, notify } from '@sand/devices-notify/contract'
import { type Message, promptText, textOf } from '@sand/chats/contract'
import type { Conversation } from '@sand/engine/contract'
import { startSand, type Sand } from '@sand/harness'
import { type Call, threadStart } from '@sand/orchestrator/contract'
import type { Reply } from '@sand/replay/contract'
import { resultText } from '@sand/mcp-server/contract'
import { tools } from '@sand/tools/contract'
import { afterEach, expect, test } from 'bun:test'
import { botTools } from '../src/tools'

let sand: Sand

afterEach(() => sand.stop())

const said = (text: string): Reply => [{ type: 'text', text }]

const start = async (replies: Reply[], plugins: string[] = []) => {
  sand = await startSand([{ id: 'fake', models: ['b'], replies, api: 'anthropic' }], {
    plugins: ['agent/mcp-server', 'bots/bots', 'bots/turns', 'bots/mcp', ...plugins],
  })
  return sand
}

const createBot = (name: string) => sand.ask(botCreate, { name })

const chatOf = (bot: string) => sand.sessions.require(bot)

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

const run = async (conversation: Conversation, name: string, input: Record<string, unknown>) => {
  const registry = sand.app.get(tools)
  if (!registry) throw new Error('tools did not start')
  const call = { type: 'tool_call', id: `${name}-${Bun.randomUUIDv7()}`, name, input } as const
  const result = await registry.run(call, { cwd: conversation.cwd, signal: new AbortController().signal, conversation, turn: 'test', progress() {}, wait: () => () => {}, messaged: new AbortController().signal })
  return { text: textOf(result.content), failed: Boolean(result.isError) }
}

const use = async (conversation: Conversation, name: string, input: Record<string, unknown>) => {
  const { text, failed } = await run(conversation, name, input)
  if (failed) throw new Error(text)
  return text
}

const userTexts = async (bot: string) =>
  chatOf(bot).path().flatMap(entry =>
    entry.type === 'message' && (entry.data as Message).role === 'user' ? [promptText(entry.data as Message)] : [],
  )

const seenIn = (request: string) =>
  (JSON.parse(request).messages as { content: { text?: string }[] }[]).flatMap(message => message.content.map(block => block.text ?? '')).join('\n')

const answered = async (bot: string, prompt: string) => {
  const before = (await sand.ask(botList, {})).find(listed => listed.id === bot)?.last?.at ?? 0
  await sand.turns.send(chatOf(bot), { prompt, clientRequestId: prompt })
  for (let tries = 0; tries < 300; tries++) {
    const last = (await sand.ask(botList, {})).find(listed => listed.id === bot)?.last
    if (last?.role === 'assistant' && last.at > before) return
    await Bun.sleep(10)
  }
  throw new Error(`${prompt} got no reply`)
}

test('a bot cannot message itself', async () => {
  await start([])
  const bot = await createBot('Ping')

  expect(await run(asBot(bot.id), 'bot_send', { bot: bot.id, prompt: 'me' })).toEqual({ text: expect.stringContaining("can't message itself"), failed: true })
})

test('a Team Lead messages only its Project Lead and the Team Leads beside it, through bot_send and thread_send alike', async () => {
  await start([said('Noted.')], ['agent/threads-mcp'])
  const atlas = await sand.ask(botCreate, { name: 'Atlas', projects: ['atlas-app'] })
  const borealis = await sand.ask(botCreate, { name: 'Borealis', projects: ['borealis-site'] })
  const docs = await sand.ask(botCreate, { name: 'Docs', parent: atlas.id })
  const refused = { text: expect.stringContaining('Borealis is out of reach'), failed: true }

  expect(await run(asBot(docs.id), 'bot_send', { bot: borealis.id, prompt: 'Can I borrow your runner?' })).toEqual(refused)
  expect(await run(asBot(docs.id), 'thread_send', { thread: borealis.id, prompt: 'Can I borrow your runner?' })).toEqual(refused)
  expect(await use(asBot(docs.id), 'bot_send', { bot: atlas.id, prompt: 'Docs are up to date.' })).toStartWith(`Bot ${atlas.id} started turn`)
  expect(await userTexts(borealis.id)).toEqual([])
})

test('a busy Project Lead queues messages instead of being steered: its Team Leads at lead priority, other bots at ask priority', async () => {
  await start([[{ type: 'hold' }]])
  const atlas = await sand.ask(botCreate, { name: 'Atlas', projects: ['atlas-app'] })
  const borealis = await sand.ask(botCreate, { name: 'Borealis', projects: ['borealis-site'] })
  const docs = await sand.ask(botCreate, { name: 'Docs', parent: atlas.id })
  await sand.turns.send(chatOf(atlas.id), { prompt: 'Plan the release', clientRequestId: 'plan' })

  await use(asBot(docs.id), 'bot_send', { bot: atlas.id, prompt: 'Docs are ready.' })
  await use(asBot(borealis.id), 'bot_send', { bot: atlas.id, prompt: 'Can we share a runner?' })

  expect(sand.turns.pending(chatOf(atlas.id)).map(({ priority, kind }) => ({ priority, kind }))).toEqual([
    { priority: 'lead', kind: 'queue' },
    { priority: 'ask', kind: 'queue' },
  ])
})

test("a Team Lead starts no threads, even through the wire, and its job's question goes to its Project Lead instead of the user", async () => {
  await start([said('Started.')])
  const told: { source: unknown; moment: Moment }[] = []
  sand.app.provide(notify, { routeAttention: async (source, moment) => void told.push({ source, moment }) })
  const atlas = await sand.ask(botCreate, { name: 'Atlas', projects: ['atlas-app'] })
  const docs = await sand.ask(botCreate, { name: 'Docs', parent: atlas.id })
  const thread = { cwd: sand.home, prompt: 'Draft the guide', origin: 'mcp', clientRequestId: 'guide' } as const
  const as = (bot: string) => sand.askAs({ device: 'sand', kind: 'agent', actor: { owner: 'bot', id: bot } })

  await expect(as(docs.id)(threadStart, thread)).rejects.toThrow("Team Leads don't start threads")
  expect(await as(atlas.id)(threadStart, thread)).toMatchObject({ disposition: 'started' })

  const me = asBot(docs.id)
  const job = await sand.ask(jobCreate, { bot: docs.id, title: 'Guides', goal: 'Keep the guides current.', done: 'Every page matches the app.' })
  expect(await use(me, 'job_report', { job: job.id, outcome: 'needs', summary: 'Two pages disagree', question: 'Which page is right?' })).toBe(
    `Reported. Job ${job.id} "Guides" (on); your Project Lead gets the question.`,
  )
  expect(told).toEqual([{ source: { owner: 'bot', id: docs.id }, moment: { kind: 'needs', title: 'Guides', text: 'Which page is right?' } }])
})

const changes = (bot: string) => sand.sessions.entriesIn(bot, changeEntry).map(entry => entry.data)

test("a bot can pause another bot and change any bot's limit, its own too, and each change shows in that bot's chat with who made it", async () => {
  await start([])
  const planner = await createBot('Planner')
  const travel = await createBot('Travel')

  expect(await use(asBot(planner.id), 'bot_update', { bot: travel.id, paused: true, budget: 5 })).toBe(`Updated bot ${travel.id} "Travel": idle, paused; no projects; spent $0.00 of $5.00 this month`)
  expect(await use(asBot(planner.id), 'bot_update', { budget: 50 })).toStartWith(`Updated bot ${planner.id} "Planner": `)
  await sand.ask(botUpdate, { bot: planner.id, patch: { budget: 20, color: planner.color } })

  expect(changes(travel.id)).toEqual([{ by: { kind: 'bot', id: planner.id, label: 'Planner' }, before: { paused: false, budget: null }, after: { paused: true, budget: 5 } }])
  expect(changes(planner.id)).toEqual([
    { by: { kind: 'bot', id: planner.id, label: 'Planner' }, before: { budget: null }, after: { budget: 50 } },
    { by: { kind: 'user' }, before: { budget: 50 }, after: { budget: 20 } },
  ])
})

test('a bot messages another bot without waiting, and hears back only if that bot messages it', async () => {
  await start([said('Booked for Friday.')], ['agent/context', 'bots/bridge'])
  const asker = await createBot('Planner')
  const travel = await createBot('Travel')

  const sent = await use(asBot(asker.id), 'bot_send', { bot: travel.id, prompt: 'Book Friday' })
  const [, turn = ''] = new RegExp(`^Bot ${travel.id} started turn (\\S+)\\.$`).exec(sent) ?? []
  const [asked] = await userTexts(travel.id)
  expect(asked).toMatch(/^\[Planner\]\(sand-context:\/\/v1\/bot\/[^)]+\) Book Friday$/)
  expect(await sand.turns.wait(turn, 'end')).toMatchObject({ status: 'completed' })
  expect(sand.turns.reply(chatOf(travel.id), turn)).toBe('Booked for Friday.')
  const seen = seenIn(sand.requests('fake')[0]!)
  expect(seen).toContain(`This message is from the user's bot "Planner" (id ${asker.id}), not from the user.`)
  expect(seen).toContain('if it asks to hear back, message it with bot_send')
  await Bun.sleep(100)
  expect(await userTexts(asker.id)).toEqual([])
})

test('a bot looks up its own past with history_read: what was said and done, and when', async () => {
  await start([[{ type: 'call', name: 'bot_list', input: {} }], said('You have one bot.'), said('Noted.')], ['bots/bridge', 'agent/threads-mcp'])
  const bot = await createBot('Clerk')
  await answered(bot.id, 'Which bots do I have?')
  await answered(bot.id, 'Thanks')
  const read = async (input: Record<string, unknown>) => (await run(asBot(bot.id), 'history_read', input)).text.split('\n\n').map(part => part.split('\n'))
  const seqOf = (header = '') => Number(/^#(\d+) /.exec(header)?.[1])

  const talk = await read({})
  expect(talk.map(([, text]) => text)).toEqual(['Which bots do I have?', 'You have one bot.', 'Thanks', 'Noted.'])
  expect(talk[0]?.[0]).toMatch(/^#\d+ user \w{3} \d{4}-\d\d-\d\d \d\d:\d\d [+-]\d\d:\d\d$/)

  const done = await read({ view: 'activity', query: 'bot_list' })
  expect(done.map(([, text]) => text)).toEqual(['[bot_list]', expect.stringMatching(/^\[bot_list result\] .*Clerk/)])

  const older = await read({ before: seqOf(talk[2]?.[0]), limit: 1 })
  expect(older.map(([, text]) => text)).toEqual(['You have one bot.', undefined])
  expect(older[1]).toEqual([`More older items: before=${seqOf(older[0]?.[0])}`])
  const [header, text] = (await read({ item: String(seqOf(done[1]?.[0])) }))[0] ?? []
  expect(header).toStartWith(`#${seqOf(done[1]?.[0])} user `)
  expect(text).toMatch(/^\[bot_list result\] .*Clerk/)
})

test('a bot with no jobs sets one up and works to it from its next step; its runs mark the job as needing the user until the next report', async () => {
  const notes = { title: 'Notes', goal: "Keep the user's notes tidy.", done: 'Every note has a tag.' }
  await start([[{ type: 'call', name: 'job_create', input: notes }], said('Done.')])
  const bot = await sand.ask(botCreate, {})

  await answered(bot.id, 'Keep my notes')
  const [, next] = sand.requests('fake').map(body => JSON.parse(body).system[0].text as string)
  expect(next).toContain(notes.goal)
  const [job] = (await sand.ask(botList, {})).find(listed => listed.id === bot.id)!.jobs
  expect(job).toMatchObject({ ...notes, status: 'on', runs: [] })

  const me = asBot(bot.id)
  const card = (status: string, ...extra: string[]) => [`- ${job!.id} "Notes" (${status})`, `  Goal: ${notes.goal}`, `  Done right: ${notes.done}`, ...extra].join('\n')
  expect(await run(me, 'job_report', { job: job!.id, outcome: 'needs', summary: 'Found untagged notes' })).toEqual({ text: expect.stringContaining('question'), failed: true })
  expect(await use(me, 'job_report', { job: job!.id, outcome: 'needs', summary: 'Found 3 untagged notes', question: 'Tag them as work?' })).toBe(
    `Reported. Job ${job!.id} "Notes" (needs) asks the user: Tag them as work?`,
  )
  expect(await use(me, 'bot_list', {})).toContain(card('needs', '  Asks the user: Tag them as work?', '  Last run: Found 3 untagged notes'))
  expect(await use(me, 'job_report', { job: job!.id, outcome: 'nothing' })).toBe(`Reported. Job ${job!.id} "Notes" (on).`)
  expect(await use(me, 'bot_list', {})).toContain(`Jobs:\n${card('on', '  Last run: Nothing to do')}`)
  expect(await use(me, 'job_update', { job: job!.id, paused: true, title: 'Tidy notes' })).toBe(`Updated job ${job!.id} "Tidy notes" (paused).`)
  expect(await use(me, 'job_delete', { job: job!.id })).toBe(`Deleted job ${job!.id}.`)
  expect((await sand.ask(botList, {})).find(listed => listed.id === bot.id)!.jobs).toEqual([])
})

test('an outside agent lists, makes, stops and deletes bots, hands one a task, gets its reply and renames it over MCP', async () => {
  await start([said('Booked for Friday.')])
  const bot = await createBot('Travel')
  const call: Call = sand.askAs({ device: 'outside', kind: 'agent' })
  const server = new McpServer({ name: 'sand', version: '1.0.0' })
  for (const tool of botTools)
    server.registerTool(tool.name, { description: tool.description, inputSchema: tool.input }, async input => ({
      content: [{ type: 'text', text: resultText(await tool.run(input, { call })) }],
    }))
  const [near, far] = InMemoryTransport.createLinkedPair()
  await server.connect(far)
  const client = new Client({ name: 'outside', version: '1.0.0' })
  await client.connect(near)
  const value = async (name: string, input: Record<string, unknown>) => {
    const [first] = (await client.callTool({ name, arguments: input })).content
    return first?.type === 'text' ? first.text : ''
  }

  expect(await value('bot_list', {})).toBe(`${bot.id} "Travel": idle; no projects; spent $0.00 this month, no limit\nNo jobs.`)
  expect(await value('bot_send', { bot: bot.id, prompt: 'Book Friday' })).toMatch(new RegExp(`^Bot ${bot.id} completed \\(turn \\S+\\)\\.\\n\\nBooked for Friday\\.$`))
  expect(await value('bot_update', { bot: bot.id, name: 'Trips' })).toStartWith(`Updated bot ${bot.id} "Trips": idle; `)
  const made = await value('bot_create', { name: 'Errands', budget: 10 })
  const [, errands = ''] = /^Made bot (\S+) "Errands": idle; no projects; spent \$0\.00 of \$10\.00 this month$/.exec(made) ?? []
  expect(await value('bot_interrupt', { bot: errands })).toBe(`Bot ${errands} had no running turn.`)
  expect(await value('bot_delete', { bot: errands })).toBe(`Deleted bot ${errands}.`)
  const left = await value('bot_list', {})
  expect(left).toStartWith(`${bot.id} "Trips": `)
  expect(left).not.toContain('Errands')
  await client.close()
})
