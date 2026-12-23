import type { Entry } from '@sand/chats/contract'
import type { PendingItem } from '@sand/engine/contract'
import type { PendingRow, Rows } from '@sand/transcript/contract'
import type { Thread } from '@sand/web-client/contract'
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ChatContext } from '../src/context'
import { pendingRows } from '../src/rows/pending'

function queued(id: string, held = false): PendingItem {
  return { id, kind: 'queue', label: id, prompt: id, at: 1, origin: 'job', priority: 'user', fresh: false, held }
}

function draw(running: boolean) {
  const changes: string[] = []
  const ctx = {
    get: () => undefined,
    kit: { metaLine: (text: string) => text, linkButton: (_: unknown, label: string) => label },
    turns: {
      withdraw: (session: string, id: string) => changes.push(`remove:${session}:${id}`),
      hold: (session: string, id: string, held: boolean) => changes.push(`hold:${session}:${id}:${held}`),
    },
    transcriptParts: {
      prompt: (entry: Entry) => {
        if (entry.id === 'three') return [{ kind: 'user', key: entry.id, parts: [], steer: true, at: entry.at }]
        return [{ kind: 'custom', key: entry.id, entry }]
      },
    },
  } as unknown as ChatContext
  const pending = [queued('one'), queued('two'), queued('held', true), queued('three'), queued('four')]
  const thread = { id: 'chat', running, pending } as Thread
  const shown: PendingRow[] = []
  const rows: Rows = {
    item(_, options) {
      if (options) shown.push(options)
      return []
    },
  }
  pendingRows(ctx, thread, rows, new Set())
  return { shown, changes, captions: shown.map(row => renderToStaticMarkup(row.note?.())) }
}

test('one status ends each waiting group, even when it ends in a notification', () => {
  const busy = draw(true)
  expect(busy.captions).toEqual(['', expect.stringContaining('after this turn'), expect.stringContaining('Held'), '', expect.stringContaining('after this turn')])
  const idle = draw(false)
  expect(idle.captions[1]).toContain('chat can run')
  expect(idle.captions[2]).toContain('Send now')
  expect(busy.captions[2]).toContain('Resume')
})

test('notification actions target their own pending ID, even without a caption', async () => {
  const { shown, changes } = draw(true)
  for (const index of [0, 2]) {
    for (const action of shown[index]!.actions) await action.run()
  }
  expect(changes).toEqual(['remove:chat:one', 'hold:chat:held:false', 'remove:chat:held'])
})
