import type { Database } from 'bun:sqlite'

const usedSql = `select distinct node.value as hash
from entries, json_tree(entries.data) as node
where (entries.data like '%"hash":%' or entries.data like '%"mediaId":%' or entries.data like '%"mediaHashes":%')
  and (
    (node.key = 'hash' and json_extract(entries.data, node.path || '.type') in ('image', 'document'))
    or (node.key = 'mediaId' and json_extract(entries.data, node.path || '.type') = 'file')
    or (node.path = '$.mediaHashes' and node.type = 'text')
  )`

export const usedMedia = (db: Database) => {
  const query = db.query<{ hash: string }, []>(usedSql)
  return () => query.all().map(row => row.hash)
}
