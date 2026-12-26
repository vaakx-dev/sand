import type { Entry } from '../contract'
import type { Database } from 'bun:sqlite'
import { entryColumns, parseRow, type Row } from './rows'

const carriedSql = `with recursive walk(id) as (
  select parent from entries where id = $before and session = $session
  union
  select e.parent from walk cross join entries e on e.id = walk.id
  where e.session = $session and e.parent is not null
)
select ${entryColumns} from walk cross join entries e on e.id = walk.id
where e.session = $session and e.type in (select value from json_each($types))`

const matchSql = `with recursive walk(id, parent, found) as (
  select null, $head, null where exists (select 1 from entries where session = $session and type = $type)
  union
  select e.id, e.parent, case when e.type = $type then e.id else walk.found end
  from walk cross join entries e on e.id = walk.parent
  where e.session = $session and ($first or walk.found is null)
)
select ${entryColumns} from walk cross join entries e on e.id = walk.found
where walk.parent is null or not $first limit 1`

export const carriedReader = (db: Database) => {
  const present = db.query<{ type: string }, { session: string; types: string }>(
    'select value as type from json_each($types) where exists (select 1 from entries where session = $session and type = value)',
  )
  return (session: string, before: string, types: string[]): Entry[] => {
    if (!types.length) return []
    const requested = JSON.stringify(types)
    const missing = new Set(present.all({ session, types: requested }).map(row => row.type))
    if (!missing.size) return []
    using query = db.prepare<Row, { session: string; before: string; types: string }>(carriedSql)
    const latest: Entry[] = []
    for (const row of query.iterate({ session, before, types: requested })) {
      if (missing.delete(row.type)) latest.push(parseRow(row))
      if (!missing.size) break
    }
    return latest.reverse()
  }
}

export function matchReader(db: Database, order: 'first' | 'latest') {
  const query = db.query<Row, { session: string; head: string; type: string; first: number }>(matchSql)
  return (session: string, head: string, type: string): Entry | undefined => {
    const row = query.get({ session, head, type, first: Number(order === 'first') })
    return row ? parseRow(row) : undefined
  }
}
