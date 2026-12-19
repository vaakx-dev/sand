import { startSand } from '@sand/harness'
import { media } from '@sand/media/contract'
import { expect, test } from 'bun:test'
import { outputOf } from '../src/content'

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
