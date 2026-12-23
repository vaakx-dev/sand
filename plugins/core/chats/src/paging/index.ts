import type { Database } from 'bun:sqlite'
import { carriedReader, matchReader } from './carried'
import type { PageSize } from '../contract'
import { pager } from './page'
import { sessionRowsById } from './rows'
import { sinceReader } from './since'

export type Paging = ReturnType<typeof createPaging>

export const createPaging = (db: Database) => {
  const parentOf = db.query<{ parent: string | null }, { id: string; session: string }>('select parent from entries where id = $id and session = $session')
  const tail = pager(db)
  return {
    tail,
    page(session: string, start: string | null, size?: PageSize) {
      const { entries, more } = tail(session, start, size)
      return { entries, more }
    },
    rows: sessionRowsById(db),
    since: sinceReader(db),
    carried: carriedReader(db),
    first: matchReader(db, 'first'),
    latest: matchReader(db, 'latest'),
    parent: (session: string, id: string) => parentOf.get({ id, session })?.parent ?? null,
  }
}
