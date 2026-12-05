import { routineDelete, routineList, routinePause } from '@sand/bot-routines/contract'
import { botCreate, botDelete, botList, botUpdate, jobCreate, jobDelete, jobUpdate } from '@sand/bots/contract'
import { type Entry, type Message, textOf } from '@sand/chats/contract'
import { type Moment, notify } from '@sand/devices-notify/contract'
import { engine } from '@sand/engine/contract'
import { permissions } from '@sand/permissions/contract'
import { startSand, type Sand } from '@sand/harness'
import { until } from '@sand/harness/until'
import type { Source } from '@sand/replay/contract'
import { type ShellRunner, shellRunner } from '@sand/shell/contract'
import { tools } from '@sand/tools/contract'
import { timestamp } from '@sand/util'
import { afterEach, expect, setSystemTime, test } from 'bun:test'

let sand: Sand

afterEach(async () => {
  await sand.stop()
  setSystemTime()
})

const said = (text: string) => ({ type: 'text', text }) as const
const at = (iso: string) => Date.parse(iso)

const start = async (replies: Source['replies'], extra: string[] = []) => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies, api: 'anthropic' }], {
    plugins: ['automation/schedules', 'agent/mcp-server', 'bots/bots', 'bots/turns', 'bots/routines', ...extra],
  })
  return sand
}

const answered = async (bot: string, text: string) => {
  const found = (await sand.ask(botList, {})).find(listed => listed.id === bot)
  return found?.status === 'idle' && found.last?.text === text
}

const conversationOf = (id: string) => ({
  id,
  owner: 'bot' as const,
  cwd: '.',
  append() {
    throw new Error('tools here do not write to the conversation')
  },
  path: () => [],
  entries: () => [],
})

const runTool = async (name: string, input: Record<string, unknown>, conversation: string) => {
  const context = { cwd: '.', signal: new AbortController().signal, conversation: conversationOf(conversation), turn: 't', progress() {}, wait: () => () => {}, messaged: new AbortController().signal }
  const result = await sand.app.get(tools)!.run({ type: 'tool_call', id: name, name, input }, context)
  return result.content.map(block => (block.type === 'text' ? block.text : '')).join('')
}

const routineWaiting = (bot: string) => sand.turns.pending(sand.sessions.require(bot)).some(item => item.origin === 'routine')

const userMessages = (entries: Entry[]) => entries.filter(entry => entry.type === 'message' && (entry.data as Message).role === 'user')

test('a bot sets a reminder, and when it is due the bot gets a routine turn in its own chat', async () => {
  setSystemTime(at('2026-11-04T17:58:00Z'))
  const reminder = { name: 'Call Ana', instructions: 'Remind the user to call Ana about lunch', at: '2026-11-04 18:00', zone: 'UTC' }
  const { ask, requests } = await start([[said('On it.'), { type: 'call', name: 'routine_create', input: reminder }], [said('I will remind you at 18:00.')], [said('Time to call Ana about lunch!')]])
  const bot = await ask(botCreate, { name: 'Errands' })

  await sand.turns.send(sand.sessions.require(bot.id), { prompt: 'Remind me at 6pm to call Ana', clientRequestId: 'one' })
  await until(() => answered(bot.id, 'I will remind you at 18:00.'))
  const [routine] = await ask(routineList, { bot: bot.id })
  expect(routine).toMatchObject({ bot: bot.id, name: 'Call Ana', when: { kind: 'once', at: at('2026-11-04T18:00:00Z') }, next: at('2026-11-04T18:00:00Z'), paused: false })
  expect(JSON.parse(requests('fake')[1]!).messages.at(-1).content[0].content[0].text).toContain('Set routine ')

  const told: Moment[] = []
  sand.app.provide(notify, { routeAttention: async (_source, moment) => void told.push(moment) })
  setSystemTime(at('2026-11-04T18:00:00Z'))
  await until(() => answered(bot.id, 'Time to call Ana about lunch!'))
  await until(async () => !(await ask(routineList, { bot: bot.id })).length)
  expect(told).toEqual([{ kind: 'routine', title: 'Call Ana', text: 'Time to call Ana about lunch!' }])

  const prompt = JSON.parse(requests('fake')[2]!).messages.at(-1).content[0].text
  expect(prompt).toStartWith(`<task-notification>\n<routine>${routine!.id}</routine>\n<kind>reminder</kind>\n<label>Call Ana</label>\n<status>due</status>`)
  expect(prompt).toContain(`<at>${timestamp(at('2026-11-04T18:00:00Z'))}</at>`)
  expect(prompt).toContain('<instructions>\nRemind the user to call Ana about lunch\n</instructions>')
  const entries = sand.sessions.require(bot.id).path()
  const fired = userMessages(entries).at(-1)!
  expect(textOf((fired.data as Message).content)).toBe(prompt)
  expect(sand.app.get(engine)!.turn('bot', fired.turn!)?.origin).toBe('routine')
})

test('routines can be paused, resumed and deleted by their bot or the user, not by another bot, and go when their bot does', async () => {
  setSystemTime(at('2026-11-04T08:00:00Z'))
  const { ask } = await start([])
  const bot = await ask(botCreate, { name: 'Briefer' })
  const other = await ask(botCreate, { name: 'Other' })
  const text = (name: string, input: Record<string, unknown>, conversation = bot.id) => runTool(name, input, conversation)

  expect(await text('routine_create', { name: 'Brief', instructions: 'Brief me', repeat: '0 9 * * 1-5', zone: 'UTC' })).toContain('repeats on cron 0 9 * * 1-5 (UTC)')
  expect(await text('routine_create', { name: 'Ping', instructions: 'Ping', repeat: '* * * * *', zone: 'UTC' }, other.id)).toContain('repeats on cron * * * * * (UTC)')
  expect(await text('routine_create', { name: 'Both', instructions: 'Ping', at: '2026-11-05 09:00', repeat: '0 9 * * *' })).toContain('exactly one of at, in_minutes or repeat')
  const [routine] = await ask(routineList, { bot: bot.id })
  expect(routine).toMatchObject({ name: 'Brief', next: at('2026-11-04T09:00:00Z') })
  const listed = await text('routine_list', {})
  expect(listed).toMatch(/^Now: [^\n]+ \([^\n]+\)\.\n/)
  expect(listed).toEndWith(`\n- ${routine!.id} "Brief" for bot ${bot.id}: repeats on cron 0 9 * * 1-5 (UTC); next Wed, 4 Nov 2026, 09:00\n  Instructions: Brief me`)
  expect(await text('routine_pause', { id: routine!.id, paused: true }, other.id)).toBe('Only Briefer or its Project Lead can change its jobs, routines and watches')

  expect(await ask(routinePause, { routine: routine!.id, paused: true })).toMatchObject({ paused: true })
  setSystemTime(at('2026-11-05T12:00:00Z'))
  expect(await text('routine_pause', { id: routine!.id, paused: false })).toStartWith(`Resumed routine ${routine!.id} "Brief"`)
  expect(await ask(routineList, { bot: bot.id })).toMatchObject([{ paused: false, next: at('2026-11-06T09:00:00Z') }])

  await text('routine_create', { name: 'Later', instructions: 'Later', in_minutes: 90 })
  expect(await ask(routineDelete, { routine: routine!.id })).toBe(true)
  expect(await ask(routineList, { bot: bot.id })).toMatchObject([{ name: 'Later', when: { kind: 'once', at: at('2026-11-05T13:30:00Z') } }])
  await ask(botDelete, { bot: bot.id })
  expect(await ask(routineList, { bot: bot.id })).toEqual([])
})

test('a routine that fires while its bot is busy waits for that turn and runs in its own, and when its turn fails it is tried again a minute later', async () => {
  setSystemTime(at('2026-11-04T17:59:58Z'))
  const { ask } = await start([[said('Working.'), { type: 'call', name: 'skill', input: {} }], [said('Did the long thing.')], [{ type: 'error', message: 'overloaded' }], [said('Time to call Ana.')]])
  const gate = Promise.withResolvers<string>()
  sand.tool('skill', () => gate.promise)
  const bot = await ask(botCreate, { name: 'Errands' })
  await runTool('routine_create', { name: 'Call Ana', instructions: 'Remind the user to call Ana', at: '2026-11-04 18:00', zone: 'UTC' }, bot.id)
  await sand.turns.send(sand.sessions.require(bot.id), { prompt: 'Do the long thing', clientRequestId: 'one' })

  setSystemTime(at('2026-11-04T18:00:00Z'))
  await until(() => routineWaiting(bot.id))
  expect(await ask(routineList, { bot: bot.id })).toMatchObject([{ name: 'Call Ana' }])

  const told: Moment[] = []
  sand.app.provide(notify, { routeAttention: async (_source, moment) => void told.push(moment) })
  gate.resolve('open')
  await until(async () => (await ask(routineList, { bot: bot.id }))[0]?.last?.outcome === 'failed')
  expect(await ask(routineList, { bot: bot.id })).toMatchObject([{ name: 'Call Ana', next: at('2026-11-04T18:01:00Z'), last: { outcome: 'failed', error: expect.stringContaining('overloaded') } }])
  expect(told).toEqual([])

  expect(sand.app.get(engine)!.turn('bot', userMessages(sand.sessions.require(bot.id).path()).at(-1)!.turn!)?.origin).toBe('routine')

  setSystemTime(at('2026-11-04T18:01:00Z'))
  await until(() => answered(bot.id, 'Time to call Ana.'))
  await until(async () => !(await ask(routineList, { bot: bot.id })).length)
  expect(told).toEqual([{ kind: 'routine', title: 'Call Ana', text: 'Time to call Ana.' }])
})

test('a routine queued behind a busy bot that gets paused is taken back instead of hanging, and is skipped while the bot stays paused', async () => {
  setSystemTime(at('2026-11-04T17:59:58Z'))
  const { ask, requests } = await start([[{ type: 'call', name: 'skill', input: {} }]])
  sand.tool('skill', () => new Promise(() => {}))
  const bot = await ask(botCreate, { name: 'Errands' })
  await runTool('routine_create', { name: 'Evening', instructions: 'Wrap up the day', repeat: '0 18 * * *', zone: 'UTC' }, bot.id)
  await sand.turns.send(sand.sessions.require(bot.id), { prompt: 'Do the long thing', clientRequestId: 'one' })

  setSystemTime(at('2026-11-04T18:00:00Z'))
  await until(() => routineWaiting(bot.id))
  await ask(botUpdate, { bot: bot.id, patch: { paused: true } })
  await until(async () => (await ask(routineList, { bot: bot.id }))[0]?.last?.outcome === 'failed')
  expect(await ask(routineList, { bot: bot.id })).toMatchObject([{ next: at('2026-11-04T18:01:00Z') }])
  expect(routineWaiting(bot.id)).toBe(false)

  setSystemTime(at('2026-11-04T18:01:00Z'))
  await until(async () => (await ask(routineList, { bot: bot.id }))[0]?.last?.outcome === 'skipped')
  expect(await ask(routineList, { bot: bot.id })).toMatchObject([{ next: at('2026-11-05T18:00:00Z'), last: { outcome: 'skipped', reason: 'Errands is paused' } }])
  expect(requests('fake')).toHaveLength(1)
})

test('a routine with a check runs it first and fires only when it prints something, which the bot gets', async () => {
  setSystemTime(at('2026-11-04T08:00:30Z'))
  const { ask, requests } = await start([[said('Two orders to ship.')]])
  let printed = ''
  sand.app.provide(shellRunner, { name: 'fake', run: async () => ({ code: 0, timedOut: false, stdout: printed, stderr: '' }) } as Pick<ShellRunner, 'name' | 'run'> as ShellRunner)
  const bot = await ask(botCreate, { name: 'Shop' })
  await runTool('routine_create', { name: 'Orders', instructions: 'Ship new orders', repeat: '* * * * *', zone: 'UTC', check: 'orders --new' }, bot.id)

  setSystemTime(at('2026-11-04T08:01:00Z'))
  await until(async () => (await ask(routineList, { bot: bot.id }))[0]?.last?.outcome === 'skipped')
  expect(await ask(routineList, { bot: bot.id })).toMatchObject([{ check: 'orders --new', last: { reason: 'The check found nothing' } }])
  expect(requests('fake')).toEqual([])

  printed = '2 new orders\n'
  setSystemTime(at('2026-11-04T08:02:00Z'))
  await until(() => answered(bot.id, 'Two orders to ship.'))
  expect(JSON.parse(requests('fake')[0]!).messages.at(-1).content[0].text).toContain('<check>\n2 new orders\n</check>')
})

test("a routine's check runs unattended only when its bot's shell calls need no OK; otherwise the bot runs it in its own turn", async () => {
  setSystemTime(at('2026-11-04T08:00:30Z'))
  const { ask, requests } = await start([[said('Nothing new to ship.')]], ['agent/permissions'])
  let runs = 0
  const run = async () => {
    runs++
    return { code: 0, timedOut: false, stdout: '2 new orders', stderr: '' }
  }
  sand.app.provide(shellRunner, { name: 'fake', run } as Pick<ShellRunner, 'name' | 'run'> as ShellRunner)
  const bot = await ask(botCreate, { name: 'Shop' })
  await runTool('routine_create', { name: 'Orders', instructions: 'Ship new orders', repeat: '* * * * *', zone: 'UTC', check: 'orders --new' }, bot.id)
  sand.app.get(permissions)!.setMode({ owner: 'bot', id: bot.id }, 'ask')

  setSystemTime(at('2026-11-04T08:01:00Z'))
  await until(() => answered(bot.id, 'Nothing new to ship.'))
  expect(runs).toBe(0)
  expect(JSON.parse(requests('fake')[0]!).messages.at(-1).content[0].text).toContain('First run the check `orders --new` with your shell tool.')
})

test('a routine whose queued turn is held or taken out of the queue fails or is skipped with a reason instead of hanging or passing as run', async () => {
  setSystemTime(at('2026-11-04T17:59:58Z'))
  const { ask } = await start([[{ type: 'call', name: 'skill', input: {} }]])
  sand.tool('skill', () => new Promise(() => {}))
  const bot = await ask(botCreate, { name: 'Errands' })
  const daily = { instructions: 'Wrap up the day', repeat: '0 18 * * *', zone: 'UTC' }
  await runTool('routine_create', { name: 'Held', ...daily }, bot.id)
  await runTool('routine_create', { name: 'Withdrawn', ...daily }, bot.id)
  const chat = sand.sessions.require(bot.id)
  await sand.turns.send(chat, { prompt: 'Do the long thing', clientRequestId: 'one' })
  const queued = (label: string) => sand.turns.pending(chat).find(item => item.label === label)!
  const routine = async (name: string) => (await ask(routineList, { bot: bot.id })).find(found => found.name === name)

  setSystemTime(at('2026-11-04T18:00:00Z'))
  await until(() => queued('Held') && queued('Withdrawn'))
  sand.turns.hold(chat, queued('Held').id, true)
  sand.turns.withdraw(chat, queued('Withdrawn').id)
  await until(async () => (await routine('Held'))?.last?.outcome === 'failed')
  await until(async () => (await routine('Withdrawn'))?.last?.outcome === 'skipped')
  expect(await routine('Held')).toMatchObject({ next: at('2026-11-04T18:01:00Z'), last: { error: expect.stringContaining('taken back from its queue') } })
  expect(await routine('Withdrawn')).toMatchObject({ next: at('2026-11-05T18:00:00Z'), last: { reason: 'It was taken out of the queue before it ran' } })
  expect(sand.turns.pending(chat)).toEqual([])
})

test('a routine that runs a job names the job to the bot, skips its runs while the job is paused, and goes when the job is deleted', async () => {
  setSystemTime(at('2026-11-04T07:59:00Z'))
  const { ask, requests } = await start([[said('Main is green again.')]])
  const bot = await ask(botCreate, { name: 'Ferry' })
  const other = await ask(botCreate, { name: 'Juno' })
  const job = await ask(jobCreate, { bot: bot.id, title: 'CI triage', goal: 'Fix red builds on main.', done: 'Main is green.' })
  const triage = { name: 'Triage', instructions: 'Check CI on main', repeat: '0 8 * * *', zone: 'UTC', job: job.id }

  expect(await runTool('routine_create', triage, other.id)).toContain(`No job ${job.id} for this bot`)
  await runTool('routine_create', triage, bot.id)
  await ask(jobUpdate, { job: job.id, patch: { paused: true } })
  setSystemTime(at('2026-11-04T08:00:00Z'))
  await until(async () => (await ask(routineList, { bot: bot.id }))[0]?.last?.outcome === 'skipped')
  expect(await ask(routineList, { bot: bot.id })).toMatchObject([{ last: { reason: 'The job “CI triage” is paused' } }])
  expect(requests('fake')).toEqual([])

  await ask(jobUpdate, { job: job.id, patch: { paused: false } })
  setSystemTime(at('2026-11-05T08:00:00Z'))
  await until(() => answered(bot.id, 'Main is green again.'))
  expect(JSON.parse(requests('fake')[0]!).messages.at(-1).content[0].text).toContain(`“CI triage” (job ${job.id})`)

  await ask(jobDelete, { job: job.id })
  expect(await ask(routineList, { bot: bot.id })).toEqual([])
})
