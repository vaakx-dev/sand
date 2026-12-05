import { startSand, type Sand } from '@sand/harness'
import { timestamp } from '@sand/util'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { threadTools } from '../src/tools'

let sand: Sand

beforeAll(async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [[{ type: 'text', text: 'pong' }]] }])
})

afterAll(() => sand.stop())

const run = (name: string, input: Record<string, unknown>) => {
  const tool = threadTools.find(each => each.name === name)
  if (!tool) throw new Error(`No thread tool ${name}`)
  return tool.run(tool.input.parse(input), { call: sand.ask, here: sand.home })
}

test('an outside agent starts a thread where it is once per request id, waits for its reply, reads its history and lists it', async () => {
  const started = String(await run('thread_start', { prompt: 'ping', model: 'fake/m', clientRequestId: 'once' }))
  expect(await run('thread_start', { prompt: 'ping', model: 'fake/m', clientRequestId: 'once' })).toBe(started)
  const [, thread = '', turn = ''] = /^Thread (\S+) started turn (\S+)\.\n/.exec(started) ?? []
  expect(started).toContain(`[ping](thread:${thread})`)
  expect(sand.turns.get(turn)?.origin).toBe('mcp')

  expect(await run('thread_wait', { thread })).toBe(`Thread ${thread} completed (turn ${turn}).\n\npong`)
  expect(await run('history_read', { thread })).toMatch(/^#\d+ user [^\n]+\nping\n\n#\d+ assistant [^\n]+\npong$/)
  const listed = String(await run('thread_list', {}))
  expect(listed).toStartWith(`- ${thread} "`)
  expect(listed).toContain(`": completed; in ${sand.home}; updated `)
  expect(await run('thread_list', { cwd: 'nowhere' })).toBe('No threads.')
  await expect(run('thread_send', { thread: 'missing', prompt: 'hello' })).rejects.toThrow('No thread missing')
  await expect(run('history_read', {})).rejects.toThrow('Name the thread, bot or project')
  await expect(run('history_read', { thread, bot: 'b' })).rejects.toThrow('Give only one of thread, bot or project')

  const later = '2030-01-02T03:04:05Z'
  expect(await run('thread_update', { thread, title: 'Ping', pinned: true })).toStartWith(`Updated thread ${thread} "Ping": completed, pinned; `)
  expect(await run('thread_update', { thread, snoozeUntil: later })).toContain(`pinned, snoozed until ${timestamp(Date.parse(later))}; `)
  expect(await run('thread_update', { thread, archived: true })).toContain(`${thread} "Ping": completed, archived; `)
  expect(await run('thread_update', { thread, archived: false, snoozeUntil: null })).toContain(`${thread} "Ping": completed; `)
  await expect(run('thread_update', { thread, model: 'nope' })).rejects.toThrow('No model matches "nope"')
  await run('thread_update', { thread, model: 'm', fast: true })
  expect(sand.sessions.require(thread).latest('settings')?.data).toEqual({ model: 'fake/m', speed: 'fast' })
  await expect(run('thread_list', { mine: true })).rejects.toThrow("Only sand's own threads, bots and projects")
})
