import { startSand, type Sand } from '@sand/harness'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { join } from 'node:path'
import { modelTool } from '../src/models/tools'

let sand: Sand

beforeAll(async () => {
  sand = await startSand([{ id: 'fake', models: ['a', 'b'], replies: [] }])
})

afterAll(() => sand.stop())

test('model list lists the models, marks the current one, and filters by query and provider', async () => {
  const chat = sand.chat('fake/b')

  const listed = await modelTool.run({ action: 'list', thread: chat.id }, { call: sand.ask })

  const [first, second, ...rest] = String(listed).split('\n')
  expect(rest).toEqual([])
  expect(first).toStartWith('- fake/a ')
  expect(first).not.toContain('current')
  expect(second).toStartWith('- fake/b ')
  expect(second).toEndWith('current')

  const byQuery = String(await modelTool.run({ action: 'list', thread: chat.id, query: 'fake/b' }, { call: sand.ask }))
  expect(byQuery.split('\n')).toHaveLength(1)
  expect(byQuery).toStartWith('- fake/b ')

  const byProvider = String(await modelTool.run({ action: 'list', thread: chat.id, provider: 'fake' }, { call: sand.ask }))
  expect(byProvider.split('\n')).toHaveLength(2)

  const missing = String(await modelTool.run({ action: 'list', thread: chat.id, provider: 'other' }, { call: sand.ask }))
  expect(missing).toBe('No matching models.')
})

test('model set_price prices a model at once and keeps the price in sand.toml beside the other settings', async () => {
  const config = '[plugins.accounts]\nstream_idle_ms = 60000\n\n[plugins.accounts.prices.a]\ninput = 1\noutput = 1\ncache_read = 0\ncache_write = 0\n'
  const configured = await startSand([{ id: 'fake', models: ['a', 'b'], replies: [] }], { config })
  try {
    await modelTool.run({ action: 'set_price', model: 'a', input: 3, output: 12, cache_read: 0.3 }, { call: configured.ask })
    await modelTool.run({ action: 'set_price', model: 'fake/b', input: 2, output: 8 }, { call: configured.ask })

    expect(configured.llm.price?.('fake/a')).toEqual({ input: 3, output: 12, cacheRead: 0.3, cacheWrite: 3 })
    expect(configured.llm.price?.('fake/b')).toEqual({ input: 2, output: 8, cacheRead: 2, cacheWrite: 2 })
    const saved = Bun.TOML.parse(await Bun.file(join(configured.home, 'sand.toml')).text())
    expect(saved).toMatchObject({
      plugins: {
        accounts: {
          stream_idle_ms: 60000,
          prices: { a: { input: 3, output: 12, cache_read: 0.3, cache_write: 3 }, 'fake/b': { input: 2, output: 8, cache_read: 2, cache_write: 2 } },
        },
      },
    })
  } finally {
    await configured.stop()
  }
})
