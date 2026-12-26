import type { SessionSummary } from '@sand/chats/contract'
import type { TurnStatus } from '@sand/engine/contract'
import type { Database } from 'bun:sqlite'
import type { AgentSettings, LastLine } from './contract'
import { lineOf } from './last'

const headSchema = [
  'create table agent_heads (session text primary key, head text not null, projection text not null) without rowid',
  `create trigger agent_heads_deleted after delete on entries begin delete from agent_heads where session = old.session; end`,
  `create trigger agent_heads_updated after update of data, parent, type, session, at, id on entries begin
    delete from agent_heads where session in (old.session, new.session);
  end`,
]

const nearest = `with recursive walk(id, depth, matched) as (
  select $head, 0, 0 where exists (select 1 from entries where session = $session and type = $type)
  union all
  select case when e.type = $type then e.id else e.parent end, w.depth + 1, e.type = $type
  from walk w cross join entries e on e.id = w.id and e.session = $session
  where not w.matched and w.depth < $depth
)
select w.id, w.depth, e.parent, e.at, e.data from walk w left join entries e on w.matched and e.id = w.id
where w.matched or w.depth = $depth`

interface Match {
  id: string | null
  parent: string | null
  at: number
  data: string | null
  depth: number
}

interface Projection {
  settings?: Partial<AgentSettings>
  last?: LastLine
}

const parse = (data: string) => {
  try {
    return JSON.parse(data)
  } catch {
    return {}
  }
}

interface HeadRow {
  session: string
  head: string | null
  projection: string | null
  status: TurnStatus | null
  ended: number | null
}

function* agentHeads(db: Database, chats: SessionSummary[], agents: ReadonlySet<string>) {
  const query = db.query<HeadRow, [string]>(`
    select a.key as session, a.value as head, h.projection, t.status, t.ended
    from json_each(?) a
    left join agent_heads h on h.session = a.key and h.head = a.value
    left join turns t on t.rowid = (
      select rowid from turns where conversation = a.key order by ordinal desc limit 1
    )`)
  const roster = chats.filter(chat => agents.has(chat.id)).map(chat => [chat.id, chat.head])
  const batch = 128
  for (let i = 0; i < roster.length; i += batch) {
    yield* query.all(JSON.stringify(Object.fromEntries(roster.slice(i, i + batch))))
  }
}

async function readHeads(db: Database, chats: SessionSummary[], agents: ReadonlySet<string>) {
  const finished = new Map<string, { session: string; status: TurnStatus; ended: number }>()
  const save = db.query('insert or replace into agent_heads (session, head, projection) values (?, ?, ?)')
  const query = db.query<Match, { session: string; head: string; type: string; depth: number }>(nearest)
  let deadline = performance.now() + 5
  const heads = new Map<string, Projection>()
  for (const { session, head, projection: cached, status, ended } of agentHeads(db, chats, agents)) {
    if (performance.now() >= deadline) {
      await Bun.sleep(0)
      deadline = performance.now() + 5
    }
    if (status !== null && ended !== null) finished.set(session, { session, status, ended })
    if (!head) continue
    if (cached !== null) {
      heads.set(session, JSON.parse(cached))
      continue
    }
    const projection: Projection = {}
    let cursor: string | null = head
    const visited = new Set<string>()
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor)
      const row: Match | null = query.get({ session, head: cursor, type: 'settings', depth: 256 })
      if (!row) break
      if (row.data !== null) {
        projection.settings = parse(row.data)
        break
      }
      cursor = row.id
      if (performance.now() >= deadline) {
        await Bun.sleep(0)
        deadline = performance.now() + 5
      }
    }
    cursor = head
    let left = 20
    while (cursor && left > 0) {
      const row: Match | null = query.get({ session, head: cursor, type: 'message', depth: left })
      if (!row?.id || row.data === null) break
      projection.last = lineOf({ id: row.id, at: row.at, data: parse(row.data) })
      if (projection.last) break
      cursor = row.parent
      left -= row.depth
    }
    heads.set(session, projection)
    save.run(session, head, JSON.stringify(projection))
  }
  return { heads, finished }
}

export { headSchema, readHeads }
