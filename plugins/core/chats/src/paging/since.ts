import type { Entry } from '../contract'
import type { Database } from 'bun:sqlite'
import { defaultPage } from './page'
import { entryColumns, parseRow, type Row } from './rows'
import { pathWalker } from './walk'

interface Cursor {
  id: string
  seq: number
}

type Params = { session: string; seq: number }

const newer = `from (
  select rowid as rid from entries where session = $session and seq is null and rowid > $seq
  union all
  select rowid from entries where session = $session and seq > $seq
) delta cross join entries e on e.rowid = delta.rid`

export const sinceReader = (db: Database) => {
  const walk = pathWalker(db)
  const byId = db.query<Cursor, { session: string; id: string }>(
    'select id, coalesce(seq, rowid) as seq from entries where session = $session and id = $id',
  )
  const bySeq = db.query<Cursor, Params>(
    `select id, rowid as seq from entries where session = $session and seq is null and rowid = $seq
     union all
     select id, seq from entries where session = $session and seq = $seq`,
  )
  const counted = db.query<{ count: number; bytes: number }, Params>(
    `select count(*) as count, coalesce(sum(coalesce(e.size, length(e.data))), 0) as bytes ${newer}`,
  )
  const after = db.query<Row, Params>(`select ${entryColumns} ${newer} order by seq`)

  return (session: string, head: string | null, from: number | string): Entry[] | undefined => {
    const cursor = typeof from === 'string' ? byId.get({ session, id: from }) : bySeq.get({ session, seq: from })
    if (!cursor || !head) return undefined
    const { count, bytes } = counted.get({ session, seq: cursor.seq })!
    if (bytes > 2 * defaultPage.bytes) return undefined
    if (!walk(session, head, count + 1).some(step => step.id === cursor.id)) return undefined
    return count ? after.all({ session, seq: cursor.seq }).map(parseRow) : []
  }
}
