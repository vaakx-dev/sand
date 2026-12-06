import { textOf } from '@sand/chats/contract'
import { startSand, type Sand } from '@sand/harness'
import type { Source } from '@sand/replay/contract'
import { afterEach, expect, test } from 'bun:test'

let sand: Sand

afterEach(() => sand.stop())

const start = async (replies: Source['replies']) => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies, api: 'anthropic' }])
  return sand.chat('fake/m')
}

test('an empty reply gets one nudge without silent escape hatch on user turns, then the turn ends', async () => {
  const chat = await start([[{ type: 'thinking', text: 'hmm' }], [{ type: 'thinking', text: 'still hmm' }]])

  const result = await sand.turns.run(chat, 'hello')

  expect(result).toMatchObject({ stopReason: 'end_turn', text: '', steps: 2 })
  const nudges = chat.messages().filter(message => message.role === 'user' && textOf(message.content).includes('empty'))
  expect(nudges).toHaveLength(1)
  expect(textOf(nudges[0]!.content)).toContain('hidden="true"')
  expect(textOf(nudges[0]!.content)).not.toContain('If you meant to say nothing')
  expect(sand.requests('fake')).toHaveLength(2)
})

test('tool calls reset consecutive empty-reply nudge counter so a later empty step is nudged again', async () => {
  const chat = await start([
    [{ type: 'thinking', text: 'first empty' }],
    [{ type: 'call', name: 'missing_tool', input: {} }],
    [{ type: 'thinking', text: 'second empty after tool' }],
    [{ type: 'text', text: 'Recovered answer.' }],
  ])

  const result = await sand.turns.run(chat, 'do the task')

  expect(result).toMatchObject({ stopReason: 'end_turn', text: 'Recovered answer.', steps: 4 })
  const nudges = chat.messages().filter(message => message.role === 'user' && JSON.stringify(message).includes('Your last reply was empty.'))
  expect(nudges).toHaveLength(2)
  expect(sand.requests('fake')).toHaveLength(4)
})

test('non-user turns keep the silent-end escape hatch in their empty-reply nudge', async () => {
  const chat = await start([[{ type: 'thinking', text: 'hmm' }], [{ type: 'thinking', text: 'quiet' }]])

  const result = await sand.turns.run(chat, 'check in', { origin: 'agent' })

  expect(result).toMatchObject({ stopReason: 'end_turn', text: '', steps: 2 })
  const nudges = chat.messages().filter(message => message.role === 'user' && JSON.stringify(message).includes('Your last reply was empty.'))
  expect(nudges).toHaveLength(1)
  expect(JSON.stringify(nudges[0])).toContain('If you meant to say nothing')
})

test('an empty reply to a notice ends the turn without a nudge', async () => {
  const chat = await start([[{ type: 'thinking', text: 'hmm' }]])

  const result = await sand.turns.run(chat, '<task-notification>done</task-notification>', { origin: 'job' })

  expect(result).toMatchObject({ stopReason: 'end_turn', text: '', steps: 1 })
  expect(sand.requests('fake')).toHaveLength(1)
})
