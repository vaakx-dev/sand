import type { Entry } from '../contract'
import type { Database } from 'bun:sqlite'
import { entryColumns, parseRow, type Row } from './rows'

const maxDepth = 10_000

const carriedSql = `with recursive walk(id, depth) as (
  select parent, 0 from entries where id = $before and session = $session
  union all
  select e.parent, walk.depth + 1 from walk join entries e on e.id = walk.id where e.parent is not null and walk.depth < ${maxDepth}
)
select ${entryColumns} from walk join entries e on e.id = walk.id and e.session = $session
where e.type in (select value from json_each($types))
order by walk.depth`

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
  const query = db.query<Row, { session: string; before: string; types: string }>(carriedSql)
  return (session: string, before: string, types: string[]): Entry[] => {
    if (!types.length) return []
    const latest = new Map<string, Row>()
    for (const row of query.all({ session, before, types: JSON.stringify(types) })) if (!latest.has(row.type)) latest.set(row.type, row)
    return [...latest.values()].map(parseRow).reverse()
  }
}

export function matchReader(db: Database, order: 'first' | 'latest') {
  const query = db.query<Row, { session: string; head: string; type: string; first: number }>(matchSql)
  return (session: string, head: string, type: string): Entry | undefined => {
    const row = query.get({ session, head, type, first: Number(order === 'first') })
    return row ? parseRow(row) : undefined
  }
}
