import type { UsageRecord } from '@sand/accounts/contract'
import { startSand } from '@sand/harness'
import { expect, test } from 'bun:test'
import { summarize } from '../src/summary/summarize'

test('windowed summaries match full history when records repeat across chats and turns cross the cutoff', async () => {
  const sand = await startSand([])
  try {
    const { sessions } = sand
    const chat = sessions.thread(sand.home)
    const copy = sessions.thread(sand.home)
    const boundary = Date.UTC(2030, 0, 1)
    const record = (id: string, tags: Partial<UsageRecord> = {}): UsageRecord => ({
      id, model: 'demo/one', source: 'demo', usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0 }, ...tags,
    })
    chat.append('usage', record('early'), { at: 1, turn: 'long' })
    copy.append('usage', record('early'), { at: 2, turn: 'fresh' })
    chat.append('usage', record('middle'), { at: boundary, turn: 'long' })
    copy.append('usage', record('middle'), { at: boundary, turn: 'fresh' })
    copy.append('usage', record('early'), { at: boundary + 1 })
    chat.append('usage', record('first'), { at: boundary, turn: 'fresh' })
    chat.append('usage', record('second'), { at: boundary + 1, turn: 'fresh' })
    chat.append('usage', record('model', { model: 'demo/two' }), { at: boundary, turn: 'long' })
    chat.append('usage', record('source', { source: 'other' }), { at: boundary, turn: 'long' })
    chat.append('usage', record('pc', { pc: 'west' }), { at: boundary, turn: 'long' })
    chat.append('usage', record('standalone'), { at: boundary + 2 })
    chat.append('usage', record('long'), { at: boundary + 2 })
    const history = { list: sessions.list, usageSince: () => sessions.entriesOfType('usage') }
    for (const since of [0, 2, boundary - 1, boundary, boundary + 1, boundary + 2, boundary + 3]) {
      const query = { since, zone: 'UTC', bucket: 'day' as const }
      const expected = summarize({ sessions: history }, query)
      const actual = summarize({ sessions }, query)
      expect(actual).toEqual({ ...expected, until: actual.until })
    }
  } finally {
    await sand.stop()
  }
})
