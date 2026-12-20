import { startSand } from '@sand/harness'
import { media } from '@sand/media/contract'
import { expect, test } from 'bun:test'
import { outputOf } from '../src/content'

test('a leading empty text block still separates the next block in a capped answer', async () => {
  const sand = await startSand([])
  try {
    const output = await outputOf(sand.app.get(media)!, { content: [{ type: 'text', text: '' }, { type: 'text', text: 'a'.repeat(20_000) }] })
    expect(output).toEqual([{ type: 'text', text: `\n${'a'.repeat(9999)}\n… 1 characters omitted; ask the tool for less …\n${'a'.repeat(10_000)}` }])
  } finally {
    await sand.stop()
  }
})

test('structured answers stop reading after the preview budget', async () => {
  const sand = await startSand([])
  try {
    const structuredContent = {
      answer: 'a'.repeat(4_000_000),
      get remainder() { throw new Error('read beyond preview') },
    }
    const output = await outputOf(sand.app.get(media)!, { content: [], structuredContent })
    expect(output.length).toBeLessThan(21_000)
    expect(output).toContain('ask the tool for less')
  } finally {
    await sand.stop()
  }
})
