import { forksOf } from './branches'
import type { EntryCache } from './cache'
import { type AppendMeta, type Entry, type EntryPage, type Message, ownerOf, type Session, type SessionInfo } from './contract'
import type { Database } from 'bun:sqlite'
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

const measureEntries = (entries: Entry[]) => {
  const sizes = entries.map(entry => JSON.stringify(entry.data).length)
  const bytes = sizes.reduce((sum, size) => sum + size, 0)
  return { sizes, bytes }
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

export const createSession = (db: Database, info: SessionInfo, hooks: SessionHooks, cache: EntryCache, paging: Paging): Session => {
  const insert = db.query(
    'insert into entries (id, session, parent, at, type, data, size, seq, turn) values ($id, $session, $parent, $at, $type, $data, $size, $seq, $turn)',
  )
  const nextSeq = db.query<{ seq: number }, { session: string }>('insert or replace into changes (session) values ($session) returning seq')
  const headOf = db.query<{ head: string | null }, { id: string }>('select head from chats where id = $id')
  const setHead = db.query('update chats set head = $head where id = $id')
  const load = db.query<Row, { session: string }>(`select ${entryColumns} from entries e where e.session = $session`)
  let entries: Map<string, Entry> | undefined
  let tail: TailCache | undefined
  let known = info.head
  const unload = () => {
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

  const write = db
    .transaction((type: string, data: unknown, { id = Bun.randomUUIDv7(), at = Date.now(), turn }: AppendMeta) => {
      const parent = current()
      const { seq } = nextSeq.get({ session: info.id })!
      const json = JSON.stringify(data)
      insert.run({ id, session: info.id, parent, at, type, data: json, size: json.length, seq, turn: turn ?? null })
      setHead.run({ head: id, id: info.id })
      known = id
      const entry: Entry = { id, session: info.id, parent, at, type, data, seq, ...(turn && { turn }) }
      return { entry, size: json.length }
    })
    .immediate

  const session: Session = {
    ...info,
    get owner() {
      return ownerOf(session.kind)
    },
    get head() {
      return current()
    },
    append(type, data, meta = {}) {
      const { entry, size } = write(type, data, meta)
      if (entries) entries.set(entry.id, entry)
      if (tail) tail = tail.head === entry.parent ? advanceTail(tail, entry, size) : undefined
      hooks.entry(session, entry)
      return entry
    },
    entry: id => all().get(id),
    entriesById: ids => {
      current()
      if (entries) return ids.flatMap(id => entries!.get(id) ?? [])
      return paging.rows(info.id, ids)
    },
    path() {
      const path: Entry[] = []
      const map = all()
      for (let entry = known ? map.get(known) : undefined; entry; entry = map.get(entry.parent ?? '')) {
        path.push(entry)
      }
      return path.reverse()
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
          const loaded = paging.page(info.id, head)
          tail = { head, entries: loaded.entries, more: loaded.more, ...measureEntries(loaded.entries) }
          cache.touch(info.id, unload)
          return { entries: tail.entries.slice(), more: tail.more }
        }
      }
      return paging.page(info.id, before ? paging.parent(info.id, before) : session.head, size)
    },
    since: after => paging.since(info.id, session.head, after),
    carried: (before, types) => paging.carried(info.id, before, types),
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
      hooks.update(session)
    },
  }
  return session
}
