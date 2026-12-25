import { errorCode } from '@sand/util/fs'
import type { Database } from 'bun:sqlite'

const candidate = (source: string) => `(
  instr(${source}.data, '"hash"') or instr(${source}.data, '"mediaId"') or instr(${source}.data, '"mediaHashes"')
) and json_valid(${source}.data)`

const reference = (source: 'new' | 'e') => `${candidate(source)} and node.type = 'text' and (
    (node.key = 'hash' and json_extract(${source}.data, node.path || '.type') in ('image', 'document'))
    or (node.key = 'mediaId' and json_extract(${source}.data, node.path || '.type') = 'file')
    or node.path = '$.mediaHashes'
  )`

const insert = `insert into media_refs(entry, hash)
  select distinct new.id, node.value from json_tree(new.data) node where ${reference('new')};`
const remove = 'delete from media_refs where entry = old.id;'

export const mediaSchema = [
  'create table media_refs (entry text not null, hash text not null, primary key(entry, hash)) without rowid',
  'create index media_refs_hash on media_refs(hash)',
  'create table media_scan (id integer primary key check(id = 1), cursor integer not null)',
  'insert into media_scan values (1, 0)',
  `create trigger entries_media_insert after insert on entries begin ${insert} end`,
  `create trigger entries_media_update after update of id, data on entries begin ${remove} ${insert} end`,
  `create trigger entries_media_delete after delete on entries begin ${remove} end`,
]

export async function backfill(db: Database, signal?: AbortSignal) {
  const progress = db.query<{ cursor: number }, []>('select cursor from media_scan')
  const next = db.query<{ last: number | null }, [number]>(
    'select max(rowid) as last from (select rowid from entries where rowid > ? order by rowid limit 32)',
  )
  const read = db.query<{ id: string; value: string }, [number, number]>(`
    select e.id, node.value from entries e not indexed, json_tree(e.data) node
    where e.rowid > ? and e.rowid <= ? and ${reference('e')}`)
  const save = db.query('update media_scan set cursor = ?')
  const add = db.query('insert or ignore into media_refs(entry, hash) values (?, ?)')
  const advance = db.transaction(() => {
    const scan = progress.get()
    if (!scan) return true
    const deadline = performance.now() + 4
    const refs = []
    let cursor = scan.cursor
    do {
      const last = next.get(cursor)!.last
      if (last === null) {
        if (cursor !== scan.cursor) break
        db.run('delete from media_scan')
        return true
      }
      for (const ref of read.all(cursor, last)) refs.push(ref)
      cursor = last
    } while (performance.now() < deadline)
    for (const ref of refs) add.run(ref.id, ref.value)
    save.run(cursor)
    return false
  })
  while (!signal?.aborted) {
    try {
      if (advance.deferred()) return
    } catch (error) {
      const code = errorCode(error)
      if (code !== 'SQLITE_BUSY' && code !== 'SQLITE_BUSY_SNAPSHOT') throw error
    }
    await Bun.sleep(0)
  }
}

async function scan(path: string, signal: AbortSignal) {
  const worker = new Worker(new URL('./worker.ts', import.meta.url).href)
  const { promise, resolve, reject } = Promise.withResolvers<void>()
  const cancel = () => resolve()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    worker.onmessage = ({ data }: MessageEvent<string | null>) => data ? reject(new Error(data)) : resolve()
    worker.onerror = event => reject(new Error(event.message))
    worker.postMessage(path)
    await promise
  } finally {
    signal.removeEventListener('abort', cancel)
    worker.terminate()
  }
}

export function usedMedia(db: Database) {
  const incomplete = db.query('select 1 from media_scan')
  const contains = db.query('select 1 from media_refs where hash = ? limit 1')
  return async (signal: AbortSignal) => {
    if (!signal.aborted && incomplete.get()) {
      if (db.filename === ':memory:') await backfill(db, signal)
      else await scan(db.filename, signal)
    }
    if (signal.aborted) return () => true
    if (incomplete.get()) throw new Error('Media reference scan did not finish')
    return (hash: string) => Boolean(contains.get(hash))
  }
}
