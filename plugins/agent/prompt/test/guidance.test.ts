import { type Message, userParts } from '@sand/chats/contract'
import { startSand } from '@sand/harness'
import { expect, test } from 'bun:test'
import { Guidance } from '../src/guidance'

test('compare complete rules without erasing exceptions, case-sensitive arguments or examples', () => {
  const review = new Guidance()
  review.file('Global AGENTS.md', '- Always use Bun.\n- Keep build logs.\n- Check the Dev branch.')
  review.file('Project AGENTS.md', '- Never use Bun.\n- Keep build logs for release builds.\n- Check the dev branch.\n```\n- Keep build logs.\n```')
  review.rule('Keep build logs.', '^a1b2c3d4')
  review.file('Nested', '- Keep build logs.\n  Only for local builds.')
  review.file('Additional', 'Do not keep build logs.')
  expect(review.findings()).toEqual([
    'Possible conflict: Global AGENTS.md:1 and Project AGENTS.md:1',
    'Possible conflict: Global AGENTS.md:2 and Additional:1',
    'Repeated rule: Global AGENTS.md:2 and ^a1b2c3d4',
  ])
})

test('only explicit repeat corrections in direct user turns get a private reminder in the same session', async () => {
  const replies = Array.from({ length: 7 }, () => [{ type: 'text' as const, text: 'Done.' }])
  const sand = await startSand([{ id: 'fake', models: ['m'], api: 'anthropic', replies }])
  try {
    const chat = sand.chat('fake/m')
    const other = sand.chat('fake/m')
    const correction = 'Correction: Keep the build logs.'
    await sand.turns.run(chat, correction, { origin: 'agent' })
    await sand.turns.run(chat, correction)
    await sand.turns.run(other, correction)
    await sand.turns.run(chat, 'Keep the build logs.')
    await sand.turns.run(chat, 'Keep the build logs.')
    await sand.turns.run(chat, correction, { origin: 'job' })
    await sand.turns.run(chat, correction)
    const notes = sand.requests('fake').map(body => {
      const { messages } = JSON.parse(body) as { messages: Message[] }
      return messages.flatMap(userParts).flatMap(part => part.kind === 'feedback' && part.feedback.source === 'guidance' ? [part.feedback] : [])
    })
    expect(notes.map(items => items.length)).toEqual([0, 0, 0, 0, 0, 0, 1])
    expect(notes.at(-1)?.[0]?.hidden).toBe(true)
    expect(notes.at(-1)?.[0]?.text).not.toContain('build logs')
  } finally {
    await sand.stop()
  }
})
