import type { Database } from 'bun:sqlite'
import type { SendResult } from '../contract'

const keepFor = 7 * 24 * 60 * 60 * 1000

export const createReceipts = (db: Database) => {
  db.run('create index if not exists receipts_request on receipts (conversation, request)')
  db.run('create index if not exists receipts_at on receipts (at)')
  const found = db.query<{ result: string }, { conversation: string; request: string }>(
    'select result from receipts where conversation = $conversation and request = $request',
  )
  const written = db.query("insert into receipts (owner, conversation, request, result, at) values ('thread', $conversation, $request, $result, $at)")
  const pruned = db.query('delete from receipts where at < $before')
  const cleared = db.query('delete from receipts where conversation = $conversation')

  return {
    get(conversation: string, request: string): SendResult | undefined {
      const row = found.get({ conversation, request })
      return row ? JSON.parse(row.result) : undefined
    },
    put: (conversation: string, request: string, result: SendResult) =>
      void written.run({ conversation, request, result: JSON.stringify(result), at: Date.now() }),
    prune: () => void pruned.run({ before: Date.now() - keepFor }),
    clear: (conversation: string) => void cleared.run({ conversation }),
  }
}

export type Receipts = ReturnType<typeof createReceipts>
