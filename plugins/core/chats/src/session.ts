import { forksOf } from './branches'
import type { EntryCache } from './cache'
import type { AppendMeta, Entry, EntryPage, Message, Session, SessionInfo } from './contract'
import { afterCommit, type Ledger, phase } from '@sand/ledger/contract'
import type { Paging } from './paging'
import { defaultPage } from './paging/page'
import { entryColumns, parseRow, type Row } from './paging/rows'

export interface SessionHooks {
  entry(session: Session, entry: Entry): void
  update(session: Session): void
}

interface TailCache {
  head: string | null
  entries: Entry[]
  sizes: number[]
  bytes: number
  more: boolean
}

const sliceTail = (tail: TailCache, maxEntries: number, maxBytes?: number): EntryPage => {
  let count = 0
  let bytes = 0
  for (let index = tail.entries.length - 1; index >= 0 && count < maxEntries; index--) {
    const size = tail.sizes[index]!
    if (count > 0 && maxBytes !== undefined && bytes + size > maxBytes) break
    bytes += size
    count++
  }
  const entries = tail.entries.slice(tail.entries.length - count)
  return { entries, more: tail.more || count < tail.entries.length }
}

const advanceTail = (tail: TailCache, entry: Entry, size: number): TailCache => {
  const entries = [...tail.entries, entry]
  const sizes = [...tail.sizes, size]
  let bytes = tail.bytes + size
  let more = tail.more
  while (entries.length > 1 && (entries.length > defaultPage.entries || bytes > defaultPage.bytes)) {
    entries.shift()
    bytes -= sizes.shift()!
    more = true
  }
  return { head: entry.id, entries, sizes, bytes, more }
}

export const createSession = (ledger: Ledger, info: SessionInfo, hooks: SessionHooks, cache: EntryCache, paging: Paging): Session => {
  const { db, tx } = ledger
  const insert = db.query(
    `insert into entries (id, session, parent, at, type, data, size, seq, turn, client_request_id)
     values ($id, $session, $parent, $at, $type, $data, $size, $seq, $turn, $clientRequestId)`,
  )
  const nextSeq = db.query<{ seq: number }, { session: string }>('insert or replace into changes (session) values ($session) returning seq')
  const headOf = db.query<{ head: string | null }, { id: string }>('select head from chats where id = $id')
  const setHead = db.query('update chats set head = $head where id = $id')
  const load = db.query<Row, { session: string }>(`select ${entryColumns} from entries e where e.session = $session`)
  const chain = db.query<Row, { session: string; head: string; turn: string | null; through: string | null; types: string | null }>(
    `with recursive walk(id) as (
      select $head
      union all
      select e.parent from walk cross join entries e on e.id = walk.id
      where e.session = $session and e.parent is not null and e.id is not $through
        and ($types is null or e.type not in (select value from json_each($types)))
    ) select ${entryColumns} from walk cross join entries e on e.id = walk.id
      where e.session = $session and ($turn is null or e.turn = $turn)`,
  )
  let active: Entry[] | undefined
  let entries: Map<string, Entry> | undefined
  let tail: TailCache | undefined
  let known = info.head
  const unload = () => {
    active = undefined
    entries = undefined
    tail = undefined
  }
  const current = () => {
    const head = headOf.get({ id: info.id })?.head ?? null
    if (head !== known) {
      unload()
      known = head
    }
    return head
  }
  const all = () => {
    current()
    const map = (entries ??= new Map(load.all({ session: info.id }).map(row => [row.id, parseRow(row)])))
    cache.touch(info.id, unload)
    return map
  }

  const write = (type: string, data: unknown, json: string, { id = Bun.randomUUIDv7(), at = Date.now(), turn, clientRequestId }: AppendMeta) => {
    const size = json.length
    return tx(() => {
      const parent = current()
      const { seq } = nextSeq.get({ session: info.id })!
      insert.run({ id, session: info.id, parent, at, type, data: json, size, seq, turn: turn ?? null, clientRequestId: clientRequestId ?? null })
      setHead.run({ head: id, id: info.id })
      known = id
      const entry: Entry = { id, session: info.id, parent, at, type, data, seq, ...(turn && { turn }), ...(clientRequestId && { clientRequestId }) }
      return { entry, size }
    })
  }

  const session: Session = {
    ...info,
    get head() {
      return current()
    },
    prepareAppend(type, data) {
      const json = JSON.stringify(data)
      return (meta = {}) => {
        const { entry, size } = write(type, data, json, meta)
        active?.push(entry)
        entries?.set(entry.id, entry)
        if (tail) tail = tail.head === entry.parent ? advanceTail(tail, entry, size) : undefined
        afterCommit(db, () => hooks.entry(session, entry))
        return entry
      }
    },
    append: (type, data, meta) => session.prepareAppend(type, data)(meta),
    entry: id => session.entriesById([id])[0],
    entriesById: ids => {
      current()
      if (entries) return ids.flatMap(id => entries!.get(id) ?? [])
      return paging.rows(info.id, ids)
    },
    path(turn, through) {
      if (turn === undefined) return session.pathSince(through ?? null)
      const head = current()
      if (!head) return []
      const finish = phase('chats.turn')
      const rows = chain.all({ session: info.id, head, turn, through: through ?? null, types: null })
      const path = rows.reverse().map(parseRow)
      finish(path.length)
      return path
    },
    pathSince(stopAt, stopTypes = []) {
      const head = current()
      if (!head) return []
      cache.touch(info.id, unload)
      if (active) {
        if (stopAt || stopTypes.length) {
          const at = active.findLastIndex(entry => entry.id === stopAt || stopTypes.includes(entry.type))
          if (at >= 0) return active.slice(at)
        }
        if (!active[0]?.parent) return active.slice()
      }
      const finish = phase('chats.path')
      const types = stopTypes.length ? JSON.stringify(stopTypes) : null
      const rows = chain.all({ session: info.id, head: active?.[0]?.parent ?? head, turn: null, through: stopAt, types })
      const prefix = rows.reverse().map(parseRow)
      finish(prefix.length)
      active = active ? prefix.concat(active) : prefix
      return active.slice()
    },
    page(before, size) {
      if (before === undefined) {
        const head = current()
        if (tail && tail.head === head) {
          cache.touch(info.id, unload)
          if (size === undefined) return { entries: tail.entries.slice(), more: tail.more }
          const wanted = size.entries ?? defaultPage.entries
          if (wanted <= tail.entries.length || !tail.more) return sliceTail(tail, wanted, size.bytes)
        }
        if (size === undefined) {
          const loaded = paging.tail(info.id, head)
          tail = { head, ...loaded }
          cache.touch(info.id, unload)
          return { entries: tail.entries.slice(), more: tail.more }
        }
      }
      return paging.page(info.id, before ? paging.parent(info.id, before) : session.head, size)
    },
    since: after => paging.since(info.id, session.head, after),
    carried: (before, types) => paging.carried(info.id, before, types),
    first(type) {
      const head = current()
      return head ? paging.first(info.id, head, type) : undefined
    },
    latest(type) {
      const head = current()
      return head ? paging.latest(info.id, head, type) : undefined
    },
    forks: () => forksOf(session.entries()),
    entries: () => [...all().values()].sort((a, b) => a.seq - b.seq),
    messages: () => session.path().flatMap(entry => (entry.type === 'message' ? [entry.data as Message] : [])),
    checkout(entry) {
      setHead.run({ head: entry, id: info.id })
      known = entry
      tail = undefined
      active = undefined
      afterCommit(db, () => hooks.update(session))
    },
  }
  return session
}
