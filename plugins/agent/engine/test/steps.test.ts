import { startSand, type Sand } from '@sand/harness'
import type { Reply } from '@sand/replay/contract'
import { afterEach, expect, test } from 'bun:test'

let sand: Sand

afterEach(() => sand.stop())

const looks = (): Reply => [{ type: 'call', name: 'look_around', input: {} }]

test('a turn stops cleanly at its step limit, and the next message carries on in a fresh turn', async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [looks(), looks(), looks(), [{ type: 'text', text: 'Carried on.' }]], api: 'anthropic' }], {
    options: { engine: { max_steps: 2 } },
  })
  const chat = sand.chat('fake/m')

  const capped = await sand.turns.run(chat, 'Keep looking')

  expect(capped).toMatchObject({ stopReason: 'max_steps', steps: 2, error: 'Stopped after 2 steps, the most one turn may take. Send a message to carry on.' })
  expect(sand.requests('fake')).toHaveLength(2)
  expect(sand.turns.list(chat).find(turn => turn.stopReason === 'max_steps')?.status).toBe('failed')

  const next = await sand.turns.run(chat, 'Go on')

  expect(next).toMatchObject({ stopReason: 'end_turn', text: 'Carried on.', steps: 2 })
})
