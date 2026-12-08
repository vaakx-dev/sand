import { ask } from '@sand/ask/contract'
import type { Message } from '@sand/chats/contract'
import { startSand } from '@sand/harness'
import { pickSet } from '@sand/model/contract'
import { expect, test } from 'bun:test'
import { askTitle } from '../src/ask'

const prompt: Message = { role: 'user', content: [{ type: 'text', text: 'Fix the clock drift on wake' }] }
const titleReply = [{ type: 'text' as const, text: '{"title":"Fix clock drift on wake"}' }]

test('title generation uses none effort when supported, lowest effort when reasoning is mandatory, and omits effort when unsupported', async () => {
  const sand = await startSand(
    [
      {
        id: 'fake',
        api: 'anthropic',
        models: [
          { name: 'optional', label: 'Optional', efforts: ['none', 'low', 'medium'] },
          { name: 'mandatory', label: 'Mandatory', efforts: ['low', 'medium', 'high'] },
          { name: 'plain', label: 'Plain', efforts: [] },
        ],
        replies: [titleReply, titleReply, titleReply],
      },
    ],
    { plugins: ['agent/ask', 'agent/thread-titles'] },
  )
  try {
    const asker = sand.app.get(ask)!
    const thread = sand.sessions.thread(sand.home)
    await sand.ask(pickSet, { use: 'default', model: 'fake/optional', effort: 'medium' })

    expect(await askTitle(asker, thread, prompt, AbortSignal.timeout(5_000))).toBe('Fix clock drift on wake')

    await sand.ask(pickSet, { use: 'text', model: 'fake/mandatory', effort: 'high' })
    expect(await askTitle(asker, thread, prompt, AbortSignal.timeout(5_000))).toBe('Fix clock drift on wake')

    await sand.ask(pickSet, { use: 'text', model: 'fake/plain' })
    expect(await askTitle(asker, thread, prompt, AbortSignal.timeout(5_000))).toBe('Fix clock drift on wake')

    const sent = sand.requests('fake').map(raw => {
      const body = JSON.parse(raw) as { model?: string; thinking?: { type?: string }; output_config?: { effort?: string } }
      return { model: body.model, thinking: body.thinking?.type, effort: body.output_config?.effort }
    })
    expect(sent).toEqual([
      { model: 'optional', thinking: 'disabled', effort: undefined },
      { model: 'mandatory', thinking: undefined, effort: 'low' },
      { model: 'plain', thinking: undefined, effort: undefined },
    ])
  } finally {
    await sand.stop()
  }
})
