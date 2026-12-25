import { columnsOf, type Ledger } from '@sand/ledger/contract'
import type { Database } from 'bun:sqlite'
import { headSchema } from './heads'
import { rmSync } from 'node:fs'
import { join } from 'node:path'

interface InternalCleanup {
  doomedIds: string[]
  dirIds: string[]
}

const DOOMED_CTE = `with recursive doomed(id) as (
  select id from agents where role = 'internal'
  union
  select child.id from (
    select id, parent from agents
    union all
    select id, parent from chats
  ) child join doomed d on child.parent = d.id
)`

const DOOMED_AGENTS_ONLY_CTE = `with recursive doomed(id) as (
  select id from agents where role = 'internal'
  union
  select a.id from agents a join doomed d on a.parent = d.id
)`

function adoptBots(db: Database) {
  const columns = columnsOf(db, 'bots')
  if (!columns.has('folder_id')) return []
  const limits = ['turns_per_hour', 'turns_per_day', 'tokens_per_hour', 'tokens_per_day']
  const caps = limits.map(column => columns.has(column) ? `b.${column}` : 'null')
  return [
    `insert into agents (id, role, name, initial, color, group_name, computer, folders, cwd, paused, budget, created, updated, ${limits.join(', ')})
      select b.id, 'bot', b.name, b.initial, b.color, f.name, b.computer, b.projects, c.cwd, b.paused, b.budget, b.created, b.updated, ${caps.join(', ')}
      from bots b join chats c on c.id = b.id left join bot_folders f on f.id = b.folder_id
      where c.kind = 'bot' and c.archived is null`,
  ]
}

function adoptProjectAgents(db: Database) {
  if (!tableExists(db, 'project_agents')) return []
  return [
    `insert into agents (id, role, name, initial, color, folders, cwd, paused, budget, created, updated,
      turns_per_hour, turns_per_day, tokens_per_hour, tokens_per_day)
      select p.id, 'bot', p.name, substr(p.name, 1, 1), 'grey', json_array(p.project_id), c.cwd, p.paused, p.budget, p.created, p.updated,
        p.turns_per_hour, p.turns_per_day, p.tokens_per_hour, p.tokens_per_day
      from project_agents p join chats c on c.id = p.id where c.kind = 'project' and c.archived is null`,
  ]
}

function createRegistry(db: Database) {
  const imports = [...adoptBots(db), ...adoptProjectAgents(db)]
  if (imports.length) imports.push("update chats set kind = 'agent' where kind in ('bot', 'project') and id in (select id from agents where role = 'bot')")
  return [
    `create table agents (
      id text primary key,
      role text not null,
      parent text,
      name text not null,
      initial text not null,
      color text not null,
      group_name text,
      computer text not null default 'none',
      folders text not null default '[]',
      cwd text,
      paused integer not null default 0,
      budget real,
      turns_per_hour integer,
      turns_per_day integer,
      tokens_per_hour integer,
      tokens_per_day integer,
      created integer not null,
      updated integer not null
    )`,
    'create index agents_parent on agents (parent)',
    'create index agents_role on agents (role)',
    ...imports,
  ]
}

const schema = [
  createRegistry,
  [
    "update agents set role = 'bot' where role = 'project'",
    `${DOOMED_CTE} delete from entries where session in (select id from doomed)`,
    `${DOOMED_CTE} insert or replace into changes (session) select id from chats where id in (select id from doomed)`,
    `${DOOMED_CTE} delete from chats where id in (select id from doomed)`,
    `${DOOMED_AGENTS_ONLY_CTE} delete from agents where id in (select id from doomed)`,
  ],
  [],
  headSchema,
] as const

const OPTIONAL_CLEANUP: readonly { table: string; sql: string; needs?: string }[] = [
  { table: 'memory_entries', sql: 'delete from memory_entries where agent_id in (select value from json_each(?))' },
  { table: 'memory_history', sql: 'delete from memory_history where agent_id in (select value from json_each(?))' },
  { table: 'memory_purged', sql: 'delete from memory_purged where agent_id in (select value from json_each(?))' },
  { table: 'memory_refs', sql: 'delete from memory_refs where agent_id in (select value from json_each(?))' },
  { table: 'turns', sql: 'delete from turns where conversation in (select value from json_each(?))' },
  { table: 'pending', sql: 'delete from pending where conversation in (select value from json_each(?))' },
  { table: 'receipts', sql: 'delete from receipts where conversation in (select value from json_each(?))' },
  { table: 'provider_threads', sql: 'delete from provider_threads where conversation in (select value from json_each(?))' },
  { table: 'handoffs', sql: 'delete from handoffs where conversation in (select value from json_each(?))' },
  { table: 'permission_rules', sql: 'delete from permission_rules where conversation in (select value from json_each(?))' },
  { table: 'permission_decisions', sql: 'delete from permission_decisions where conversation in (select value from json_each(?))' },
  { table: 'permission_modes', sql: 'delete from permission_modes where conversation in (select value from json_each(?))' },
  { table: 'thread_starts', sql: 'delete from thread_starts where thread in (select value from json_each(?))' },
  {
    table: 'thread_starters',
    sql: 'delete from thread_starters where thread in (select value from json_each(?1)) or id in (select value from json_each(?1))',
  },
  { table: 'thread_owed', sql: 'delete from thread_owed where thread in (select value from json_each(?))' },
  {
    table: 'turn_callbacks',
    sql: 'delete from turn_callbacks where thread in (select value from json_each(?1)) or target_id in (select value from json_each(?1))',
  },
  {
    table: 'message_search',
    needs: 'message_search_blocks',
    sql: 'delete from message_search where rowid in (select rowid from message_search_blocks where chat in (select value from json_each(?)))',
  },
  { table: 'message_search_blocks', sql: 'delete from message_search_blocks where chat in (select value from json_each(?))' },
  { table: 'schedules', sql: "delete from schedules where json_extract(body, '$.subject') in (select value from json_each(?))" },
  {
    table: 'watches',
    sql: "delete from watches where json_extract(body, '$.subject') in (select value from json_each(?1)) or json_extract(body, '$.target') in (select value from json_each(?1))",
  },
]

function tableExists(db: Database, name: string): boolean {
  return Boolean(db.query("select 1 from sqlite_master where type = 'table' and name = ?").get(name))
}

function schemaVersion(db: Database, owner: string): number {
  if (!tableExists(db, 'schema')) return 0
  return db.query<{ version: number }, [string]>('select version from schema where owner = ?').get(owner)?.version ?? 0
}

function collectInternalCleanup(db: Database): InternalCleanup | undefined {
  if (!tableExists(db, 'agents') || schemaVersion(db, 'agents') >= 2) return undefined
  const cte = tableExists(db, 'chats') ? DOOMED_CTE : DOOMED_AGENTS_ONLY_CTE
  const doomedIds = db.query<{ id: string }, []>(`${cte} select id from doomed`).all().map(row => row.id)
  if (doomedIds.length === 0) return undefined
  const dirIds = db
    .query<{ id: string }, []>(`${DOOMED_AGENTS_ONLY_CTE} select id from agents where id in (select id from doomed) and cwd is null`)
    .all()
    .map(row => row.id)
  return { doomedIds, dirIds }
}

function cleanupInternalRemnants(ledger: Ledger, root: string, { doomedIds, dirIds }: InternalCleanup): void {
  for (const id of dirIds) rmSync(join(root, id), { recursive: true, force: true })
  const idsJson = JSON.stringify(doomedIds)
  ledger.tx(() => {
    for (const step of OPTIONAL_CLEANUP) {
      if (!tableExists(ledger.db, step.table)) continue
      if (step.needs && !tableExists(ledger.db, step.needs)) continue
      ledger.db.query(step.sql).run(idsJson)
    }
  })
}

function migrateAgents(ledger: Ledger, root: string): void {
  const doomed = collectInternalCleanup(ledger.db)
  ledger.migrate('agents', schema)
  if (doomed) cleanupInternalRemnants(ledger, root, doomed)
}

export { migrateAgents, schema }
