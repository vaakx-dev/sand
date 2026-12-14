import { expect, test } from 'bun:test'
import { statusText } from '../src/status'

const notesUrl = 'https://example.org/releases/v2'

const statusWithChanges = (count: number) =>
  statusText({
    installed: true,
    channel: 'release',
    available: true,
    later: false,
    checking: false,
    phase: 'idle',
    notices: [],
    latest: {
      channel: 'release',
      tag: 'v2',
      name: 'Second release',
      publishedAt: 1,
      notesUrl,
      build: { id: 'abcdef', time: 1 },
      changes: Array.from({ length: count }, (_, i) => ({ commit: String(i), type: 'fix', summary: `change ${i + 1}` })),
    },
  })

const newestTen = Array.from({ length: 10 }, (_, i) => `- fix: change ${i + 1}`)

test('ten changes appear in full without a footer', () => {
  expect(statusWithChanges(10).split('Changes:\n')[1]).toBe(newestTen.join('\n'))
})

test('long changelogs keep the notes link, newest ten changes and omitted count', () => {
  const status = statusWithChanges(100)
  expect(status).toContain(`Notes: ${notesUrl}\n`)
  expect(status.split('Changes:\n')[1]).toBe([...newestTen, '... and 90 more (see release notes)'].join('\n'))
})
