import type { Ledger } from '@sand/ledger/contract'
import { Database } from 'bun:sqlite'
import { afterEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrateBotsToProjects, MIGRATION_NAME } from '../src/migrate'
import { schema } from '../src/schema'

const tempDirs: string[] = []
const openDbs: Database[] = []

afterEach(() => {
  for (const db of openDbs.splice(0)) db.close()
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const createLegacyEnv = () => {
  const home = mkdtempSync(join(tmpdir(), 'sand-migrate-'))
  tempDirs.push(home)
  const dbPath = join(home, 'sand.db')
  const db = new Database(dbPath, { strict: true })
  openDbs.push(db)

  const ledger: Ledger = {
    db,
    tx: fn => db.transaction(fn)(),
    migrate(_owner, steps) {
      for (const batch of steps) {
        for (const sql of batch) db.run(sql)
      }
    },
    compact: () => undefined,
  }

  ledger.migrate('projects', schema)

  db.run(`create table bots (
    id text primary key,
    name text not null,
    domain text not null default '',
    parent text,
    projects text,
    paused integer not null default 0,
    budget real,
    turns_per_hour integer,
    turns_per_day integer,
    tokens_per_hour integer,
    tokens_per_day integer,
    created integer not null,
    updated integer not null
  )`)

  db.run(`create table chats (
    id text primary key,
    kind text not null,
    project text
  )`)

  db.run(`create table permission_modes (
    owner text not null,
    conversation text not null,
    mode text not null,
    at integer not null,
    primary key (owner, conversation)
  )`)

  db.run(`create table permission_rules (
    id text primary key,
    owner text not null,
    conversation text not null
  )`)

  db.run(`create table permission_decisions (
    id text primary key,
    owner text not null,
    conversation text not null
  )`)

  db.run(`create table schedules (id text primary key, body text not null, state text)`)
  db.run(`create table watches (id text primary key, body text not null, state text, queue text not null, sending text, wakes text)`)

  db.run(`create table bot_jobs (
    id text primary key,
    bot text not null,
    title text not null,
    goal text not null,
    done text not null,
    paused integer not null,
    created integer not null,
    updated integer not null
  )`)

  db.run(`create table memory_entries (
    id text not null,
    space text not null,
    owner text not null,
    kind text not null,
    topic text not null,
    text text not null,
    source text not null,
    created integer not null,
    updated integer not null,
    verified_at integer not null,
    ttl_days integer,
    supersedes text,
    conflicts text,
    status text not null,
    trigger_path text,
    trigger_hash text,
    tasks text not null,
    primary key (space, owner, id)
  )`)

  return { home, db, ledger }
}

const insertBot = (
  db: Database,
  bot: { id: string; name: string; domain?: string; parent?: string | null; projects: string[]; updated?: number; created?: number; budget?: number | null },
) => {
  db.query(
    `insert into bots (id, name, domain, parent, projects, paused, budget, created, updated)
     values ($id, $name, $domain, $parent, $projects, 0, $budget, $created, $updated)`,
  ).run({
    id: bot.id,
    name: bot.name,
    domain: bot.domain ?? '',
    parent: bot.parent ?? null,
    projects: JSON.stringify(bot.projects),
    budget: bot.budget ?? null,
    created: bot.created ?? 100,
    updated: bot.updated ?? 100,
  })
  db.query("insert into chats (id, kind, project) values ($id, 'bot', null)").run({ id: bot.id })
}

const insertMemory = (db: Database, owner: string, id: string, topic: string, text: string) => {
  db.query(
    `insert into memory_entries (
      id, space, owner, kind, topic, text, source, created, updated, verified_at,
      ttl_days, supersedes, conflicts, status, trigger_path, trigger_hash, tasks
    ) values ($id, 'bot', $owner, 'fact', $topic, $text, 'agent', 100, 100, 100, null, null, null, 'active', null, null, '[]')`,
  ).run({ id, owner, topic, text })
}

test('migrates all 5 legacy bot shapes losslessly, creates backup, and is idempotent', () => {
  const { home, db, ledger } = createLegacyEnv()

  insertBot(db, { id: 'bot-solo', name: 'Errands', projects: [] })
  insertMemory(db, 'bot-solo', 'mem-solo', 'Prefs', 'Use short summaries')

  insertBot(db, { id: 'bot-p1', name: 'Alpha', projects: ['proj-1'], budget: 50, updated: 500 })
  insertMemory(db, 'bot-p1', 'mem-p1', 'Build', 'Run bun test')
  db.query("insert into permission_modes (owner, conversation, mode, at) values ('bot', 'bot-p1', 'auto', 100)").run()
  db.query("insert into permission_rules (id, owner, conversation) values ('rule-1', 'bot', 'bot-p1')").run()
  db.query("insert into permission_decisions (id, owner, conversation) values ('dec-1', 'bot', 'bot-p1')").run()
  db.query("insert into bot_jobs (id, bot, title, goal, done, paused, created, updated) values ('job-1', 'bot-p1', 'Triage', 'Review PRs', 'Zero open', 0, 100, 100)").run()
  db.query('insert into schedules (id, body, state) values ($id, $body, null)').run({
    id: 'sched-1',
    body: JSON.stringify({ id: 'sched-1', owner: 'bot-routines', subject: 'bot-p1', data: { bot: 'bot-p1' } }),
  })
  db.query("insert into watches (id, body, state, queue, sending, wakes) values ($id, $body, null, '[]', null, '[]')").run({
    id: 'watch-1',
    body: JSON.stringify({ id: 'watch-1', owner: 'bot-watches', subject: 'bot-p1', data: { bot: 'bot-p1' } }),
  })

  insertBot(db, { id: 'bot-p2-old', name: 'Older', projects: ['proj-2'], updated: 200 })
  insertBot(db, { id: 'bot-p2-new', name: 'Newer', projects: ['proj-2'], updated: 900 })

  insertBot(db, { id: 'bot-multi', name: 'Cross', projects: ['proj-1', 'proj-2'] })
  insertMemory(db, 'bot-multi', 'mem-multi', 'Notes', 'Tracks two repos')

  insertBot(db, { id: 'team-under-p1', name: 'API Team', domain: 'API', parent: 'bot-p1', projects: ['proj-1'] })
  insertBot(db, { id: 'team-orphan-p3', name: 'Orphan Team', domain: 'Infra', parent: 'bot-multi', projects: ['proj-3'] })
  insertBot(db, { id: 'team-orphan-none', name: 'Unattached', domain: 'Misc', parent: 'missing-parent', projects: [] })
  insertMemory(db, 'team-orphan-none', 'mem-orphan', 'Misc', 'Keep this note')

  mkdirSync(join(home, 'notify'), { recursive: true })
  writeFileSync(
    join(home, 'notify', 'routing.json'),
    JSON.stringify([
      { source: { owner: 'bot', id: 'bot-p1' }, moment: { kind: 'done', title: 'Alpha', text: 'Ready' } },
      { source: { owner: 'bot', id: 'bot-solo' }, moment: { kind: 'done', title: 'Errands', text: 'Done' } },
    ]),
  )

  expect(migrateBotsToProjects(ledger, home)).toBe(true)
  expect(existsSync(join(home, 'sand.db.pre-split.bak'))).toBe(true)

  const remainingBots = db.query<{ id: string; projects: string | null; parent: string | null }, []>('select id, projects, parent from bots order by id').all()
  expect(remainingBots.map(bot => bot.id)).toEqual(['bot-multi', 'bot-solo', 'team-orphan-none'])
  expect(remainingBots.find(bot => bot.id === 'bot-multi')?.projects).toBe('[]')
  expect(remainingBots.find(bot => bot.id === 'team-orphan-none')?.parent).toBeNull()

  expect(readFileSync(join(home, 'bots', 'bot-solo', 'memory', 'MEMORY.md'), 'utf8')).toContain('Use short summaries')
  expect(readFileSync(join(home, 'bots', 'bot-multi', 'memory', 'MEMORY.md'), 'utf8')).toContain('Tracks two repos')
  expect(readFileSync(join(home, 'bots', 'team-orphan-none', 'memory', 'MEMORY.md'), 'utf8')).toContain('Keep this note')

  const agents = db
    .query<{ id: string; project_id: string; role: string; parent_id: string | null; domain: string }, []>(
      'select id, project_id, role, parent_id, domain from project_agents order by project_id, role, id',
    )
    .all()

  expect(agents.find(agent => agent.id === 'bot-p1')).toEqual({ id: 'bot-p1', project_id: 'proj-1', role: 'lead', parent_id: null, domain: '' })
  expect(agents.find(agent => agent.id === 'team-under-p1')).toEqual({ id: 'team-under-p1', project_id: 'proj-1', role: 'team', parent_id: 'bot-p1', domain: 'API' })

  expect(agents.find(agent => agent.id === 'bot-p2-new')).toEqual({ id: 'bot-p2-new', project_id: 'proj-2', role: 'lead', parent_id: null, domain: '' })
  expect(agents.find(agent => agent.id === 'bot-p2-old')).toEqual({ id: 'bot-p2-old', project_id: 'proj-2', role: 'team', parent_id: 'bot-p2-new', domain: '' })

  const p3Lead = agents.find(agent => agent.project_id === 'proj-3' && agent.role === 'lead')
  expect(p3Lead).toBeDefined()
  expect(agents.find(agent => agent.id === 'team-orphan-p3')).toEqual({
    id: 'team-orphan-p3',
    project_id: 'proj-3',
    role: 'team',
    parent_id: p3Lead!.id,
    domain: 'Infra',
  })

  expect(db.query<{ kind: string; project: string | null }, []>("select kind, project from chats where id = 'bot-p1'").get()).toEqual({
    kind: 'project',
    project: 'proj-1',
  })
  expect(db.query<{ owner: string }, []>("select owner from permission_modes where conversation = 'bot-p1'").get()?.owner).toBe('project')
  expect(db.query<{ owner: string }, []>("select owner from permission_rules where id = 'rule-1'").get()?.owner).toBe('project')
  expect(db.query<{ owner: string }, []>("select owner from permission_decisions where id = 'dec-1'").get()?.owner).toBe('project')

  const migratedJob = db.query<{ id: string; agent_id: string; title: string; goal: string }, []>("select id, agent_id, title, goal from project_jobs where id = 'job-1'").get()
  expect(migratedJob).toEqual({ id: 'job-1', agent_id: 'bot-p1', title: 'Triage', goal: 'Review PRs\nDone: Zero open' })

  const schedBody = JSON.parse(db.query<{ body: string }, []>("select body from schedules where id = 'sched-1'").get()!.body) as { owner: string }
  expect(schedBody.owner).toBe('project-routines')
  const watchBody = JSON.parse(db.query<{ body: string }, []>("select body from watches where id = 'watch-1'").get()!.body) as { owner: string }
  expect(watchBody.owner).toBe('project-watches')

  const projMem = db.query<{ space: string; owner: string; text: string }, []>("select space, owner, text from memory_entries where id = 'mem-p1'").get()
  expect(projMem).toEqual({ space: 'project', owner: 'proj-1', text: 'Run bun test' })

  const routing = JSON.parse(readFileSync(join(home, 'notify', 'routing.json'), 'utf8')) as { source: { owner: string; id: string } }[]
  expect(routing.find(entry => entry.source.id === 'bot-p1')?.source.owner).toBe('project')
  expect(routing.find(entry => entry.source.id === 'bot-solo')?.source.owner).toBe('bot')

  const applied = db.query<{ name: string }, []>('select name from project_migrations').all()
  expect(applied.map(row => row.name)).toEqual([MIGRATION_NAME])

  const memoryBefore = readFileSync(join(home, 'bots', 'bot-solo', 'memory', 'MEMORY.md'), 'utf8')
  expect(migrateBotsToProjects(ledger, home)).toBe(false)
  expect(readFileSync(join(home, 'bots', 'bot-solo', 'memory', 'MEMORY.md'), 'utf8')).toBe(memoryBefore)
})
