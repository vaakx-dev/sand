import type { Database } from 'bun:sqlite'
import { entryColumns, parseRow, type Row } from './paging/rows'

const recordId = (prefix = '') => `case when json_valid(${prefix}data) then json_extract(${prefix}data, '$.id') end`

const turnKey = (prefix = '') => {
  const data = `${prefix}data`
  return `case when json_valid(${data}) then
    coalesce(nullif(${prefix}turn, ''), json_extract(${data}, '$.id'), '') || char(10) ||
    coalesce(json_extract(${data}, '$.model'), '') || char(10) ||
    coalesce(json_extract(${data}, '$.source'), '') || char(10) ||
    coalesce(json_extract(${data}, '$.pc'), '') end`
}

export const usageIndexes = [
  `create index entries_usage_record on entries (${recordId()}, at) where type = 'usage'`,
  `create index entries_usage_turn on entries (${turnKey()}, at) where type = 'usage'`,
]

const firstRecord = (alias: string) => `${alias}.rowid = (
  select original.rowid from entries original where original.type = 'usage'
  and ${recordId('original.')} is ${recordId(alias + '.')}
  order by original.at, original.rowid limit 1
)`

const usageSql = `select ${entryColumns} from entries e
where e.type = 'usage' and e.at >= $since
and ${firstRecord('e')}
and not exists (
  select 1 from entries step where step.type = 'usage' and step.at < $since
  and ${turnKey('step.')} = ${turnKey('e.')}
  and ${firstRecord('step')}
)
order by e.at, e.rowid`

export const usageReader = (db: Database) => {
  const query = db.query<Row, { since: number }>(usageSql)
  return (since: number) => query.all({ since }).map(parseRow)
}
