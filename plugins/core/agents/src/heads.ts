import type { SessionSummary } from '@sand/chats/contract'
import type { TurnStatus } from '@sand/engine/contract'
import type { Database } from 'bun:sqlite'
import type { AgentSettings, LastLine } from './contract'
import { lineOf } from './last'
import type { UsageEntry } from './metering/meter'

const nearest = `with recursive walk(session, id, depth, matched) as (
  select key, value, 0, 0 from json_each($heads) h
  where exists (select 1 from entries where session = h.key and type = $type)
  union all
  select w.session, case when e.type = $type then e.id else e.parent end, w.depth + 1, e.type = $type
  from walk w cross join entries e on e.id = w.id and e.session = w.session
  where not w.matched and w.depth < $depth
)
select e.session, e.id, e.parent, e.at, e.data, w.depth from walk w cross join entries e on e.id = w.id where w.matched`

interface Match {
  session: string
  id: string
  parent: string | null
  at: number
  data: string
  depth: number
}

const parse = (data: string) => {
  try {
    return JSON.parse(data)
  } catch {
    return {}
  }
}

export function readHeads(db: Database, chats: SessionSummary[], agents: ReadonlySet<string>) {
  const heads = new Map<string, string>()
  for (const chat of chats) if (agents.has(chat.id) && chat.head) heads.set(chat.id, chat.head)
  const query = db.query<Match, { heads: string; type: string; depth: number }>(nearest)
  const matches = (type: string, depth: number) => query.all({ heads: JSON.stringify(Object.fromEntries(heads)), type, depth })
  const settings = new Map<string, Partial<AgentSettings>>()
  for (const row of matches('settings', 10_001)) settings.set(row.session, parse(row.data))
  const lines = new Map<string, LastLine>()
  const remaining = new Map<string, number>()
  while (heads.size) {
    const rows = matches('message', 20)
    heads.clear()
    for (const row of rows) {
      const left = (remaining.get(row.session) ?? 20) - row.depth
      if (left < 0) continue
      const line = lineOf({ id: row.id, at: row.at, data: parse(row.data) })
      if (line) lines.set(row.session, line)
      else if (row.parent && left) {
        heads.set(row.session, row.parent)
        remaining.set(row.session, left)
      }
    }
  }
  const ended = db.query<{ session: string; status: TurnStatus; ended: number }, []>(`
    select conversation as session, status, ended from turns
    group by conversation having max(ordinal) is not null and ended is not null`).all()
  return { settings, lines, finished: new Map(ended.map(turn => [turn.session, turn])) }
}

export function* usageEntries(db: Database, since: number, sessions: ReadonlySet<string>): Generator<UsageEntry> {
  const query = db.query<{ session: string; at: number; turn: string | null; data: string }, [number]>(
    "select session, at, turn, data from entries where type = 'usage' and at >= ? order by at, rowid",
  )
  for (const row of query.iterate(since)) {
    if (sessions.has(row.session)) yield { session: row.session, at: row.at, data: parse(row.data), ...(row.turn && { turn: row.turn }) }
  }
}
