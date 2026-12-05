import type { Bots, BotSummary } from '@sand/bots/contract'
import type { Conversation } from '@sand/engine/contract'
import type { Tool, ToolContext, Tools } from '@sand/tools/contract'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDistiller, mergeEpisodes } from '../src/dream'
import { createBrief } from '../src/prompt'
import { createBotMemoryStore } from '../src/store'
import { registerBotMemoryTools } from '../src/tools'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'bot-memory-test-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function fakeBots(ids: string[]): Bots {
  const known = new Set(ids)
  const list = () => [...known].map(id => ({ id }) as BotSummary)
  return {
    list,
    get: (id: string) => (known.has(id) ? ({ id } as BotSummary) : undefined),
    folder: (id: string) => join(dir, 'bots', id),
  } as unknown as Bots
}

function conversationOf(owner: 'bot' | 'thread', id: string): Conversation {
  return { id, owner, cwd: dir, append: () => { throw new Error('unused') }, path: () => [], entries: () => [] }
}

function toolContextOf(owner: 'bot' | 'thread', id: string): ToolContext {
  const signal = new AbortController().signal
  return {
    cwd: dir,
    signal,
    messaged: signal,
    conversation: conversationOf(owner, id),
    call: { type: 'tool_call', id: 'call-1', name: 'test', input: {} },
    turn: 'turn-1',
    progress: () => {},
    wait: () => () => {},
  }
}

test('MEMORY.md read/write enforces etag conflicts and notifies on change', async () => {
  const changes: string[] = []
  const store = createBotMemoryStore({
    bots: fakeBots(['alpha']),
    distill: async ({ current, episodes }) => mergeEpisodes(current, episodes),
    onChange: bot => changes.push(bot),
  })

  const empty = await store.read('alpha')
  expect(empty.content).toBe('')
  expect(empty.episodes).toEqual([])
  expect(empty.lastDream).toBeUndefined()

  const saved = await store.write('alpha', '# Core\n\n- Likes concise updates.\n', empty.etag)
  expect(saved.etag).not.toBe(empty.etag)
  expect(changes).toEqual(['alpha'])

  await expect(store.write('alpha', 'stale write', empty.etag)).rejects.toThrow('Memory changed while you were editing')
  expect((await store.read('alpha')).content).toBe('# Core\n\n- Likes concise updates.\n')

  const forced = await store.write('alpha', '# Core\n\n- Likes daily digests.\n')
  expect((await store.read('alpha')).etag).toBe(forced.etag)

  await expect(store.read('unknown')).rejects.toThrow('No bot unknown')
})

test('daily episodes append in order, return newest-first, and brief injects recent tail and detects staleness', async () => {
  const store = createBotMemoryStore({
    bots: fakeBots(['alpha']),
    distill: async ({ current, episodes }) => mergeEpisodes(current, episodes),
  })
  const brief = createBrief(store)

  await store.write('alpha', '# Rules\n\n- Check timezone before booking.')
  await store.appendEpisode('alpha', 'Old note from Monday.', new Date(2026, 11, 1, 9, 0))
  await store.appendEpisode('alpha', 'Booked venue for Thursday.', new Date(2026, 11, 4, 14, 5))
  await store.appendEpisode('alpha', 'Sent agenda draft.', new Date(2026, 11, 5, 8, 30))
  await store.appendEpisode('alpha', 'Confirmed catering.', new Date(2026, 11, 5, 17, 15))

  const doc = await store.read('alpha')
  expect(doc.episodes.map(e => e.date)).toEqual(['2026-12-05', '2026-12-04', '2026-12-01'])
  expect(doc.episodes[0]?.text).toBe('- 08:30 Sent agenda draft.\n- 17:15 Confirmed catering.\n')

  const botConv = conversationOf('bot', 'alpha')
  const section = await brief.section(botConv)
  expect(section).toContain('Check timezone before booking.')
  expect(section).toContain('#### 2026-12-05')
  expect(section).toContain('#### 2026-12-04')
  expect(section).not.toContain('Old note from Monday.')
  expect(await brief.stale(botConv)).toBe(false)

  await store.write('alpha', '# Rules\n\n- Check timezone and currency.')
  expect(await brief.stale(botConv)).toBe(true)

  expect(await brief.section(conversationOf('thread', 'alpha'))).toBeUndefined()
  brief.forget('alpha')
  expect(await brief.stale(botConv)).toBe(false)
})

test('bot memory tools scope strictly to the calling bot and reject non-bot conversations', async () => {
  const store = createBotMemoryStore({
    bots: fakeBots(['alpha', 'beta']),
    distill: async ({ current, episodes }) => mergeEpisodes(current, episodes),
  })
  await store.write('beta', '# Secret\n\n- Beta only.')

  const registered = new Map<string, Tool>()
  const registry = {
    register(tool: Tool) {
      registered.set(tool.name, tool)
      return () => registered.delete(tool.name)
    },
  } as unknown as Tools
  const dispose = registerBotMemoryTools(registry, store)

  const readTool = registered.get('bot_memory_read')!
  const writeTool = registered.get('bot_memory_write')!
  const logTool = registered.get('bot_memory_log')!

  expect(readTool.active?.(conversationOf('bot', 'alpha'))).toBe(true)
  expect(readTool.active?.(conversationOf('thread', 't1'))).toBe(false)

  await writeTool.run({ content: '# Alpha\n\n- Handles support.' }, toolContextOf('bot', 'alpha'))
  await logTool.run({ entry: 'Triaged 4 tickets.' }, toolContextOf('bot', 'alpha'))
  const output = await readTool.run({ days: 2 }, toolContextOf('bot', 'alpha'))

  expect(output).toContain('Handles support.')
  expect(output).toContain('Triaged 4 tickets.')
  expect(output).not.toContain('Beta only.')
  expect((await store.read('beta')).content).toBe('# Secret\n\n- Beta only.')
  expect((await store.read('beta')).episodes).toEqual([])

  await expect(readTool.run({}, toolContextOf('thread', 'alpha'))).rejects.toThrow('Only a bot can access bot memory')
  dispose()
  expect(registered.size).toBe(0)
})

test('dreaming distills with ask when available, falls back cleanly, archives losslessly, and records lastDream', async () => {
  let timestamp = 1_700_000_000_000
  const llmStore = createBotMemoryStore({
    bots: fakeBots(['alpha', 'beta']),
    now: () => timestamp,
    distill: createDistiller(() => ({
      text: async () => '# Core\n\n- Consolidated weekly schedule.',
      json: async () => { throw new Error('unused') },
    })),
  })

  await llmStore.appendEpisode('alpha', 'Moved standup to 9am.', new Date(2026, 11, 3, 9, 0))
  await llmStore.appendEpisode('alpha', 'Cancelled Friday retro.', new Date(2026, 11, 4, 15, 0))

  const result = await llmStore.dream('alpha')
  expect(result).toEqual({ archived: 2 })

  const after = await llmStore.read('alpha')
  expect(after.content).toBe('# Core\n\n- Consolidated weekly schedule.\n')
  expect(after.episodes).toEqual([])
  expect(after.lastDream).toBe(timestamp)

  const memDir = join(dir, 'bots', 'alpha', 'memory')
  expect(existsSync(join(memDir, 'episodes', '2026-12-03.md'))).toBe(false)
  expect(await Bun.file(join(memDir, 'archive', '2026-12-03.md')).text()).toContain('Moved standup to 9am.')
  expect(await Bun.file(join(memDir, 'archive', '2026-12-04.md')).text()).toContain('Cancelled Friday retro.')

  expect(await llmStore.dream('alpha')).toEqual({ archived: 0 })

  const fallbackStore = createBotMemoryStore({
    bots: fakeBots(['alpha', 'beta']),
    now: () => ++timestamp,
    distill: createDistiller(() => undefined),
  })
  await fallbackStore.write('beta', '# Facts\n\n- Prefers metric.\n')
  await fallbackStore.appendEpisode('beta', 'Prefers metric.', new Date(2026, 11, 4, 10, 0))
  await fallbackStore.appendEpisode('beta', 'Uses UTC for logs.', new Date(2026, 11, 4, 11, 0))
  await fallbackStore.appendEpisode('alpha', 'Second same-day note.', new Date(2026, 11, 4, 20, 0))

  const total = await fallbackStore.dreamAll()
  expect(total).toBe(2)

  const betaDoc = await fallbackStore.read('beta')
  expect(betaDoc.content).toBe('# Facts\n\n- Prefers metric.\n- Uses UTC for logs.\n')
  expect(betaDoc.lastDream).toBe(timestamp)

  const mergedArchive = await Bun.file(join(memDir, 'archive', '2026-12-04.md')).text()
  expect(mergedArchive).toContain('Cancelled Friday retro.')
  expect(mergedArchive).toContain('Second same-day note.')
})
