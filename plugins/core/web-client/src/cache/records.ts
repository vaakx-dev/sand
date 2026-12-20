import type { Entry } from '@sand/chats/contract'
import type { SessionSummary } from '@sand/chats/contract'
import type { Thread } from '../contract'

export interface Meta {
  synced: Record<string, string>
  opened: Record<string, number>
  bytes: Record<string, number>
}

export interface SummaryRecord {
  device: string
  info: SessionSummary
}

export interface TailRecord {
  cursor?: string
  complete?: boolean
  floor?: string
  carried?: Entry[]
}

export interface CachedThread {
  tail: TailRecord
  entries: Entry[]
}

export const emptyMeta = (): Meta => ({ synced: {}, opened: {}, bytes: {} })

export const summaryOf = (thread: Thread): SummaryRecord => ({ device: thread.device, info: thread.info })

export const TAIL_LIMIT = 30

export function snapshot(thread: Thread): CachedThread | undefined {
  const { entries, info, cursor } = thread
  const head = thread.loaded && info.head && entries.has(info.head) ? info.head : cursor
  if (!head) return
  const recent: Entry[] = []
  let entry = entries.get(head)
  while (entry && recent.length < TAIL_LIMIT) {
    recent.push(entry)
    entry = entry.parent ? entries.get(entry.parent) : undefined
  }
  if (!recent.length) return
  const tail = {
    cursor: head,
    complete: !entry && thread.complete && recent.length === entries.size,
    floor: thread.floor,
    carried: entry ? undefined : thread.carried?.slice(-TAIL_LIMIT),
  }
  return { tail, entries: recent.reverse() }
}
