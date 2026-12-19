import type { Thread } from '../contract'
import type { Store } from '../threads/store'
import { transact, under, type StoreName } from '../integrations/indexed-db'
import { snapshot, summaryOf, type CachedThread, type Meta, type SummaryRecord } from './records'

const budget = { threads: 40, bytes: 30_000_000 }

export class Written {
  readonly summaries = new Map<string, string>()
  readonly tails = new Map<string, CachedThread>()
  readonly bytes = new Map<string, number>()

  adopt(meta: Meta, summaries: SummaryRecord[]) {
    for (const [id, size] of Object.entries(meta.bytes)) this.bytes.set(id, size)
    for (const record of summaries) this.summaries.set(record.info.id, JSON.stringify(record))
  }
}

function sameTail(old: CachedThread | undefined, next: CachedThread) {
  return old && old.entries.length === next.entries.length && old.entries.every((entry, i) => entry === next.entries[i]) &&
    old.tail.complete === next.tail.complete && old.tail.floor === next.tail.floor &&
    old.tail.carried?.length === next.tail.carried?.length && old.tail.carried?.every((entry, i) => entry === next.tail.carried?.[i]) !== false
}

export function writeBatch(scope: string, written: Written, opened: Map<string, number>, current?: string) {
  const bytes = new Map(written.bytes)
  const stores = new Set<StoreName>(['meta'])
  const puts = new Map<string, SummaryRecord>()
  const tails = new Map<string, CachedThread>()
  const removed = new Set<string>()
  const dropped = new Set<string>()
  const legacy = new Set<string>()

  function drop(id: string) {
    if (!bytes.delete(id)) return
    stores.add('tails')
    dropped.add(id)
    tails.delete(id)
    if (!written.tails.has(id)) legacy.add(id)
  }

  function write(thread: Thread) {
    const { id } = thread
    const record = summaryOf(thread)
    if (written.summaries.get(id) !== JSON.stringify(record)) {
      stores.add('threads')
      puts.set(id, record)
    }
    const recent = snapshot(thread)
    if (!recent || sameTail(written.tails.get(id), recent)) return
    if (bytes.has(id) && !written.tails.has(id)) legacy.add(id)
    stores.add('tails')
    tails.set(id, recent)
    bytes.set(id, JSON.stringify(recent).length)
  }

  function remove(id: string) {
    stores.add('threads')
    removed.add(id)
    drop(id)
  }

  async function flush({ synced, threads }: Store, touched: boolean) {
    if (stores.size === 1 && !touched) return
    const recent = [...bytes.keys()].sort((a, b) => (opened.get(b) ?? 0) - (opened.get(a) ?? 0))
    let total = 0
    for (const [index, id] of recent.entries()) {
      total += bytes.get(id) ?? 0
      if (id !== current && (index >= budget.threads || total > budget.bytes)) drop(id)
    }
    if (legacy.size) stores.add('entries')
    const meta: Meta = {
      synced: Object.fromEntries(synced),
      opened: Object.fromEntries([...opened].filter(([id]) => threads.has(id))),
      bytes: Object.fromEntries(bytes),
    }
    await transact([...stores], 'readwrite', pick => {
      for (const [id, summary] of puts) pick('threads').put(summary, [scope, id])
      for (const id of removed) pick('threads').delete([scope, id])
      for (const [id, tail] of tails) pick('tails').put(tail, [scope, id])
      for (const id of dropped) pick('tails').delete([scope, id])
      for (const id of legacy) pick('entries').delete(under(scope, id))
      pick('meta').put(meta, scope)
      return () => undefined
    })
    for (const [id, summary] of puts) written.summaries.set(id, JSON.stringify(summary))
    for (const id of removed) written.summaries.delete(id)
    for (const [id, tail] of tails) written.tails.set(id, tail)
    for (const id of dropped) written.tails.delete(id)
    written.bytes.clear()
    for (const [id, size] of bytes) written.bytes.set(id, size)
  }

  return { write, remove, flush }
}
