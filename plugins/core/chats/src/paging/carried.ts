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

const latestSql = `with recursive walk(id, parent, matched, depth) as (
  select null, $head, 0, -1 where exists (select 1 from entries where session = $session and type = $type)
  union all
  select e.id, e.parent, e.session = $session and e.type = $type, walk.depth + 1
  from walk cross join entries e on e.id = walk.parent
  where not walk.matched and walk.depth < ${maxDepth}
)
select ${entryColumns} from walk cross join entries e on e.id = walk.id where walk.matched`

export const carriedReader = (db: Database) => {
  const query = db.query<Row, { session: string; before: string; types: string }>(carriedSql)
  return (session: string, before: string, types: string[]): Entry[] => {
    if (!types.length) return []
    const latest = new Map<string, Row>()
    for (const row of query.all({ session, before, types: JSON.stringify(types) })) if (!latest.has(row.type)) latest.set(row.type, row)
    return [...latest.values()].map(parseRow).reverse()
  }
}

export const latestReader = (db: Database) => {
  const query = db.query<Row, { session: string; head: string; type: string }>(latestSql)
  return (session: string, head: string, type: string): Entry | undefined => {
    const row = query.get({ session, head, type })
    return row ? parseRow(row) : undefined
  }
}
