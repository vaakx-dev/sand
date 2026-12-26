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

import type { UsageRow, UsageWatermark } from './contract/session'

export const usageWatermarkSchema = [
  `create table if not exists usage_watermark (
    id integer primary key check (id = 1),
    count integer not null default 0,
    max_rowid integer not null default 0,
    rev integer not null default 0
  )`,
  `insert or ignore into usage_watermark (id, count, max_rowid, rev)
    values (1,
      (select count(*) from entries where type = 'usage'),
      coalesce((select max(rowid) from entries where type = 'usage'), 0),
      0)`,
  `create trigger if not exists entries_usage_inserted after insert on entries when new.type = 'usage' begin
    update usage_watermark set count = count + 1, max_rowid = max(max_rowid, new.rowid), rev = rev + 1 where id = 1;
  end`,
  `create trigger if not exists entries_usage_deleted after delete on entries when old.type = 'usage' begin
    update usage_watermark set
      count = count - 1,
      max_rowid = coalesce((select max(rowid) from entries where type = 'usage'), 0),
      rev = rev + 1
    where id = 1;
  end`,
  `create trigger if not exists entries_usage_updated after update on entries when old.type = 'usage' or new.type = 'usage' begin
    update usage_watermark set
      count = (select count(*) from entries where type = 'usage'),
      max_rowid = coalesce((select max(rowid) from entries where type = 'usage'), 0),
      rev = rev + 2
    where id = 1;
  end`,
]

const watermarkSql = `select
  w.count as count,
  w.max_rowid as maxRowid,
  w.rev as rev,
  coalesce((select max(seq) from changes), 0) as chatSeq,
  coalesce((select epoch from sync where id = 1), '') as epoch
from usage_watermark w
where w.id = 1`

const allUsageSql = `select rowid, session, at, turn, data from entries where type = 'usage' order by at, rowid`

const afterUsageSql = `select rowid, session, at, turn, data from entries not indexed where type = 'usage' and rowid > $afterRowid order by rowid`

export const usageReader = (db: Database) => {
  const query = db.query<Row, { since: number }>(usageSql)
  return (since: number) => query.all({ since }).map(parseRow)
}

export const usageFeed = (db: Database) => {
  const watermarkQuery = db.query<UsageWatermark, []>(watermarkSql)
  const page = db.query<UsageRow, [number, number]>(
    "select rowid, session, at, turn, data from entries where type = 'usage' and (at, rowid) > (?, ?) order by at, rowid limit 512",
  )
  const allQuery = db.query<UsageRow, []>(allUsageSql)
  const afterQuery = db.query<UsageRow, { afterRowid: number }>(afterUsageSql)
  return {
    usageWatermark: (): UsageWatermark => watermarkQuery.get() ?? { count: 0, maxRowid: 0, rev: 0, chatSeq: 0, epoch: '' },
    usagePage: (at: number, rowid: number) => page.all(at, rowid),
    usageAll: (): UsageRow[] => allQuery.all(),
    usageAfter: (afterRowid: number): UsageRow[] => afterQuery.all({ afterRowid }),
  }
}
