import { botMemory, botMemoryDream, botMemoryRead, botMemoryWrite } from '@sand/bot-memory/contract'
import { botCreate, botDelete, botList } from '@sand/bots/contract'
import { startSand, type Sand } from '@sand/harness'
import type { Source } from '@sand/replay/contract'
import { afterEach, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

let sand: Sand

afterEach(() => sand.stop())

const said = (text: string) => ({ type: 'text', text }) as const

const call = (name: string, input: Record<string, unknown>) => [{ type: 'call' as const, name, input }]

const start = (replies: Source['replies'], extraPlugins: string[] = []) =>
  startSand([{ id: 'fake', api: 'anthropic', models: ['m'], replies }], {
    plugins: ['bots/bots', 'bots/memory', 'bots/turns', ...extraPlugins],
  })

const service = () => sand.app.get(botMemory)!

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

test('MEMORY.md supports read, write, etag conflict checks, and bot removal', async () => {
  sand = await start([])
  const bot = await sand.ask(botCreate, { name: 'Planner' })

  const initial = await sand.ask(botMemoryRead, { bot: bot.id })
  expect(initial.content).toBe('')
  expect(initial.episodes).toEqual([])
  expect(initial.lastDream).toBeUndefined()

  const first = await sand.ask(botMemoryWrite, { bot: bot.id, content: '# Core\n\n- Prefers morning standups.\n', etag: initial.etag })
  expect(first.etag).not.toBe(initial.etag)

  await expect(
    sand.ask(botMemoryWrite, { bot: bot.id, content: 'stale overwrite', etag: initial.etag }),
  ).rejects.toThrow('Memory changed while you were editing')

  const afterConflict = await sand.ask(botMemoryRead, { bot: bot.id })
  expect(afterConflict.content).toBe('# Core\n\n- Prefers morning standups.\n')
  expect(afterConflict.etag).toBe(first.etag)

  const forced = await sand.ask(botMemoryWrite, { bot: bot.id, content: '# Core\n\n- Prefers afternoon reviews.\n' })
  expect((await sand.ask(botMemoryRead, { bot: bot.id })).etag).toBe(forced.etag)

  await expect(sand.ask(botMemoryRead, { bot: 'missing-bot' })).rejects.toThrow('No bot missing-bot')

  await sand.ask(botDelete, { bot: bot.id })
  await expect(sand.ask(botMemoryRead, { bot: bot.id })).rejects.toThrow(`No bot ${bot.id}`)
})

test('daily episodes append in order, list newest-first, and inject only the recent tail into the bot prompt', async () => {
  sand = await start([[said('Ready.')]])
  const bot = await sand.ask(botCreate, { name: 'Courier' })
  await sand.ask(botMemoryWrite, { bot: bot.id, content: '# Core\n\n- Always verify shipping labels.' })

  await service().appendEpisode(bot.id, 'Checked old warehouse inventory.', new Date(2026, 11, 1, 9, 15))
  await service().appendEpisode(bot.id, 'Updated carrier rates.', new Date(2026, 11, 4, 14, 30))
  await service().appendEpisode(bot.id, 'Dispatched parcel batch A.', new Date(2026, 11, 5, 8, 5))
  await service().appendEpisode(bot.id, 'Confirmed batch A arrival.', new Date(2026, 11, 5, 16, 45))

  const doc = await sand.ask(botMemoryRead, { bot: bot.id })
  expect(doc.episodes.map(episode => episode.date)).toEqual(['2026-12-05', '2026-12-04', '2026-12-01'])
  expect(doc.episodes[0]?.text).toBe('- 08:05 Dispatched parcel batch A.\n- 16:45 Confirmed batch A arrival.\n')

  await talk(bot.id, 'Status check')
  const system = bodies()[0].system[0].text
  expect(system).toContain('Always verify shipping labels.')
  expect(system).toContain('#### 2026-12-05')
  expect(system).toContain('Dispatched parcel batch A.')
  expect(system).toContain('#### 2026-12-04')
  expect(system).toContain('Updated carrier rates.')
  expect(system).not.toContain('Checked old warehouse inventory.')
})

test('bot memory tools are strictly scoped to the calling bot and hidden from normal threads', async () => {
  sand = await start([
    call('bot_memory_write', { content: '# Notes\n\n- Alpha owns triage.' }),
    call('bot_memory_log', { entry: 'Cleared five tickets.' }),
    call('bot_memory_read', { days: 2 }),
    [said('All saved.')],
    [said('Thread reply.')],
  ])
  const alpha = await sand.ask(botCreate, { name: 'Alpha' })
  const beta = await sand.ask(botCreate, { name: 'Beta' })
  await sand.ask(botMemoryWrite, { bot: beta.id, content: '# Notes\n\n- Beta secret protocol.' })

  await talk(alpha.id, 'Save triage note and read memory')

  const alphaDoc = await sand.ask(botMemoryRead, { bot: alpha.id })
  const betaDoc = await sand.ask(botMemoryRead, { bot: beta.id })
  expect(alphaDoc.content).toBe('# Notes\n\n- Alpha owns triage.')
  expect(alphaDoc.episodes).toHaveLength(1)
  expect(alphaDoc.episodes[0]?.text).toContain('Cleared five tickets.')
  expect(betaDoc.content).toBe('# Notes\n\n- Beta secret protocol.')
  expect(betaDoc.episodes).toEqual([])

  const readResult = JSON.stringify(bodies()[3].messages.at(-1))
  expect(readResult).toContain('Alpha owns triage.')
  expect(readResult).toContain('Cleared five tickets.')
  expect(readResult).not.toContain('Beta secret protocol.')

  const thread = sand.sessions.thread(sand.home)
  await sand.turns.run(thread, 'Hello from thread')
  const threadTools: string[] = (bodies().at(-1).tools ?? []).map((tool: { name: string }) => tool.name)
  expect(threadTools).not.toContain('bot_memory_read')
  expect(threadTools).not.toContain('bot_memory_write')
  expect(threadTools).not.toContain('bot_memory_log')
})

test('dreaming distills episodes into MEMORY.md, archives processed files losslessly, and records lastDream', async () => {
  sand = await start([])
  const bot = await sand.ask(botCreate, { name: 'Archivist' })
  await sand.ask(botMemoryWrite, { bot: bot.id, content: '# Facts\n\n- Uses metric units.\n' })

  await service().appendEpisode(bot.id, 'Uses metric units.', new Date(2026, 11, 3, 10, 0))
  await service().appendEpisode(bot.id, 'Weekly sync moved to Thursdays.', new Date(2026, 11, 3, 15, 20))
  await service().appendEpisode(bot.id, 'Reports go to the ops channel.', new Date(2026, 11, 4, 11, 5))

  const before = Date.now()
  const dreamed = await sand.ask(botMemoryDream, { bot: bot.id })
  expect(dreamed).toEqual({ archived: 2 })

  const doc = await sand.ask(botMemoryRead, { bot: bot.id })
  expect(doc.episodes).toEqual([])
  expect(doc.lastDream).toBeGreaterThanOrEqual(before)
  expect(doc.content).toContain('- Uses metric units.')
  expect(doc.content.match(/Uses metric units\./g)).toHaveLength(1)
  expect(doc.content).toContain('- Weekly sync moved to Thursdays.')
  expect(doc.content).toContain('- Reports go to the ops channel.')

  const memoryDir = join(sand.home, 'bots', bot.id, 'memory')
  expect(existsSync(join(memoryDir, 'episodes', '2026-12-03.md'))).toBe(false)
  expect(existsSync(join(memoryDir, 'episodes', '2026-12-04.md'))).toBe(false)
  expect(await Bun.file(join(memoryDir, 'archive', '2026-12-03.md')).text()).toContain('Weekly sync moved to Thursdays.')
  expect(await Bun.file(join(memoryDir, 'archive', '2026-12-04.md')).text()).toContain('Reports go to the ops channel.')

  expect(await sand.ask(botMemoryDream, { bot: bot.id })).toEqual({ archived: 0 })

  await service().appendEpisode(bot.id, 'Added evening backup check.', new Date(2026, 11, 4, 21, 0))
  expect(await sand.ask(botMemoryDream, { bot: bot.id })).toEqual({ archived: 1 })
  const mergedArchive = await Bun.file(join(memoryDir, 'archive', '2026-12-04.md')).text()
  expect(mergedArchive).toContain('Reports go to the ops channel.')
  expect(mergedArchive).toContain('Added evening backup check.')
})
