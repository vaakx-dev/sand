import type { Entry } from '@sand/chats/contract'
import { transact, under } from '../integrations/indexed-db'
import { emptyMeta, TAIL_LIMIT, type CachedThread, type Meta, type SummaryRecord, type TailRecord } from './records'

export interface CachedScope {
  kept: boolean
  meta: Meta
  summaries: SummaryRecord[]
}

function legacyTail(scope: string, id: string, tail: TailRecord) {
  return transact(['entries'], 'readonly', pick => {
    const entries: Entry[] = []
    const read = (key: string) => {
      const request = pick('entries').get([scope, id, key])
      request.onsuccess = () => {
        const entry = request.result as Entry | undefined
        if (!entry) return
        entries.push(entry)
        if (entry.parent && entries.length < TAIL_LIMIT) read(entry.parent)
      }
    }
    if (tail.cursor) read(tail.cursor)
    return () => {
      if (!entries.length) return
      const truncated = entries.length === TAIL_LIMIT && entries.at(-1)?.parent
      const carried = truncated ? undefined : tail.carried
      return { tail: { ...tail, complete: false, carried }, entries: entries.reverse() }
    }
  })
}

export async function readThread(scope: string, id: string) {
  const found = await transact(['tails'], 'readonly', pick => {
    const request = pick('tails').get([scope, id])
    return () => request.result as CachedThread | TailRecord | undefined
  })
  if (!found) return
  if ('entries' in found) return { cached: found, legacy: false }
  const cached = await legacyTail(scope, id, found)
  if (cached) return { cached, legacy: true }
}

export const readScope = (scope: string) =>
  transact(['meta', 'threads'], 'readonly', pick => {
    const meta = pick('meta').get(scope)
    const summaries = pick('threads').getAll(under(scope))
    return (): CachedScope => ({
      kept: meta.result !== undefined,
      meta: { ...emptyMeta(), ...(meta.result as Meta | undefined) },
      summaries: summaries.result as SummaryRecord[],
    })
  })
