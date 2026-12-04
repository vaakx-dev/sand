import { expect, test } from 'bun:test'
import { stringifyWire } from '../src/socket/serialize'

test('stringifyWire trims sensitive and heavy blocks and serializes sessions in one pass', () => {
  const session = {
    id: 'chat-1',
    created: 100,
    cwd: '/work/demo',
    project: 'demo',
    head: 'e-1',
    kind: 'thread',
    parent: null,
    origin: 'user',
    title: 'Demo',
    talked: 200,
    seen: true,
    pinned: false,
    archived: false,
    snoozed: null,
    position: null,
    owner: 'user',
    path: () => [],
  }

  const parsed = JSON.parse(
    stringifyWire({
      session,
      signal: new AbortController().signal,
      helper: () => 'skip',
      blocks: [
        { type: 'thinking', text: 'thought', signature: 'secret-sig' },
        { type: 'redacted_thinking', data: 'encrypted' },
        { type: 'image', mediaType: 'image/png', data: 'base64-img' },
        { type: 'document', mediaType: 'application/pdf', data: 'base64-pdf', name: 'doc.pdf' },
        { type: 'text', text: 'visible' },
      ],
    }),
  )

  expect(parsed.session).toEqual({
    $session: {
      id: 'chat-1',
      created: 100,
      cwd: '/work/demo',
      project: 'demo',
      head: 'e-1',
      kind: 'thread',
      parent: null,
      origin: 'user',
      title: 'Demo',
      talked: 200,
      seen: true,
      pinned: false,
      archived: false,
      snoozed: null,
      position: null,
    },
  })
  expect('signal' in parsed).toBe(false)
  expect('helper' in parsed).toBe(false)
  expect(parsed.blocks).toEqual([
    { type: 'thinking', text: 'thought' },
    { type: 'redacted_thinking', data: '' },
    { type: 'image', mediaType: 'image/png' },
    { type: 'document', mediaType: 'application/pdf', name: 'doc.pdf' },
    { type: 'text', text: 'visible' },
  ])
})
