import { agentDelete, agentList } from '@sand/agents/contract'
import { startSand } from '@sand/harness'
import { createLedger, databaseFile } from '@sand/ledger/contract'
import { afterEach, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRecords } from '../src/records'
import { migrateAgents, schema } from '../src/schema'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function seedChatsTables(db: Database): void {
  db.run(`create table chats (
    id text primary key,
    created integer not null,
    cwd text not null,
    project text,
    head text,
    kind text not null,
    parent text,
    origin text,
    title text not null default '',
    talked integer not null default 0,
    seen integer not null default 1,
    pinned integer not null default 0,
    archived integer,
    snoozed integer,
    position real
  )`)
  db.run(
    'create table entries (id text primary key, session text not null, parent text, at integer not null, type text not null, data text not null, size integer, seq integer, turn text)',
  )
  db.run('create table changes (seq integer primary key autoincrement, session text not null unique)')
}

function seedBots(db: Database): void {
  db.exec(`create table bots (id text primary key, name text not null, initial text not null, color text not null,
    computer text not null, created integer not null, updated integer not null, paused integer not null default 0,
    budget real, projects text not null default '[]', folder_id text);
    create table bot_folders (id text primary key, name text not null, created integer not null);
    insert into bot_folders values ('team', 'Navigation', 1);
    insert into bots values ('a', 'Harbor', 'H', 'sky', 'none', 1, 2, 1, 10, '["charts"]', 'team');
    insert into chats (id, created, cwd, kind, head) values ('a', 1, 'bots/a', 'bot', 'last');`)
}

function seedProjects(db: Database): void {
  db.exec(`create table project_agents (id text primary key, project_id text not null, role text not null, name text not null,
    domain text not null default '', parent_id text, paused integer not null default 0, budget real, turns_per_hour integer,
    turns_per_day integer, tokens_per_hour integer, tokens_per_day integer, created integer not null, updated integer not null);
    insert into project_agents (id, project_id, role, name, turns_per_day, created, updated) values ('p', 'charts', 'lead', 'Pilot', 4, 1, 2);
    insert into chats (id, created, cwd, kind, head) values ('p', 1, 'charts', 'project', 'last');`)
}

test('beta.10 bots keep their existing conversation, folder and settings after agent adoption', () => {
  using db = new Database(':memory:', { strict: true })
  const ledger = createLedger(db)
  seedChatsTables(db)
  seedBots(db)
  const root = makeTempDir('sand-bot-upgrade-')
  migrateAgents(ledger, root)
  const records = createRecords(db)
  expect(records.get('a')).toMatchObject({ role: 'bot', name: 'Harbor', paused: true, budget: 10, group: 'Navigation', folders: ['charts'], cwd: 'bots/a' })
  expect(db.query('select id, kind, head from chats').get()).toEqual({ id: 'a', kind: 'agent', head: 'last' })
  records.save({ ...records.get('a')!, name: 'Beacon' })
  migrateAgents(ledger, root)
  expect(records.get('a')?.name).toBe('Beacon')
})

test('project conversations from the split registry remain available as bots', () => {
  using db = new Database(':memory:', { strict: true })
  const ledger = createLedger(db)
  seedChatsTables(db)
  seedProjects(db)
  migrateAgents(ledger, makeTempDir('sand-project-upgrade-'))
  expect(createRecords(db).get('p')).toMatchObject({ role: 'bot', name: 'Pilot', turnsPerDay: 4, folders: ['charts'], cwd: 'charts' })
  expect(db.query('select kind, head from chats').get()).toEqual({ kind: 'agent', head: 'last' })
})

test('beta.10 boots with its active bot and stays empty after the last bot is deleted', async () => {
  const home = makeTempDir('sand-beta10-')
  {
    using db = new Database(databaseFile(home), { strict: true })
    createLedger(db)
    seedChatsTables(db)
    seedBots(db)
    db.exec(`insert into schema values ('chats', 5), ('bots', 9);
      create table sync (id integer primary key, epoch text not null);
      insert into sync values (1, 'epoch');`)
  }
  const start = () => startSand([], { home, config: '' })
  const sand = await start()
  try {
    expect(sand.problems()).toEqual([])
    expect(await sand.ask(agentList, { role: 'bot' })).toMatchObject([{ id: 'a', name: 'Harbor' }])
    expect(await sand.ask(agentDelete, { agentId: 'a' })).toBe(true)
  } finally {
    await sand.stop()
  }
  const restarted = await start()
  try {
    expect(restarted.problems()).toEqual([])
    expect(await restarted.ask(agentList, { role: 'bot' })).toEqual([])
  } finally {
    await restarted.stop()
  }
}, 30_000)

test.each([1, 2])('unified registry v%i ignores retired bots and project agents on upgrade and restart', version => {
  using db = new Database(':memory:', { strict: true })
  const ledger = createLedger(db)
  seedChatsTables(db)
  ledger.migrate('agents', schema.slice(0, version))
  seedBots(db)
  seedProjects(db)
  if (version === 2) insertAgent(db, { id: 'current', role: 'bot', name: 'Harbor' })
  const root = makeTempDir('sand-unified-')
  const records = createRecords(db)
  migrateAgents(ledger, root)
  expect(records.list().map(bot => bot.id)).toEqual(version === 2 ? ['current'] : [])
  records.remove('current')
  migrateAgents(ledger, root)
  expect(records.list()).toEqual([])
  expect(db.query('select kind from chats order by id').all()).toEqual([{ kind: 'bot' }, { kind: 'project' }])
})

test('archived legacy conversations stay archived and out of the agent registry', () => {
  using db = new Database(':memory:', { strict: true })
  const ledger = createLedger(db)
  seedChatsTables(db)
  seedBots(db)
  seedProjects(db)
  db.run('update chats set archived = 42')
  migrateAgents(ledger, makeTempDir('sand-archived-'))
  expect(createRecords(db).list()).toEqual([])
  expect(db.query('select kind, archived from chats order by id').all()).toEqual([{ kind: 'bot', archived: 42 }, { kind: 'project', archived: 42 }])
})

function seedOptionalTables(db: Database): void {
  db.run(
    `create table memory_entries (id text not null, agent_id text not null, topic text not null, text text not null, primary key (agent_id, id))`,
  )
  db.run('create table memory_history (seq integer primary key, agent_id text not null, entry text not null)')
  db.run('create table memory_purged (agent_id text not null, id text not null, at integer not null, primary key (agent_id, id))')
  db.run('create table memory_refs (agent_id text primary key, etag integer not null)')
  db.run('create table turns (id text primary key, conversation text not null)')
  db.run('create table pending (id text primary key, conversation text not null)')
  db.run('create table receipts (owner text not null, conversation text not null, request text not null, primary key (owner, conversation, request))')
  db.run('create table provider_threads (id text primary key, conversation text not null)')
  db.run('create table handoffs (id text primary key, conversation text not null)')
  db.run('create table permission_rules (id text primary key, conversation text not null)')
  db.run('create table permission_decisions (id text primary key, conversation text not null)')
  db.run('create table permission_modes (owner text not null, conversation text not null, primary key (owner, conversation))')
  db.run('create table thread_starts (request text primary key, thread text not null)')
  db.run('create table thread_starters (thread text primary key, owner text not null, id text not null)')
  db.run('create table thread_owed (thread text primary key, pc text not null)')
  db.run('create table turn_callbacks (request_id text not null, thread text not null, target_id text not null, primary key (request_id, target_id))')
  db.run(`create virtual table message_search using fts5(text, chat, content='', contentless_delete=1)`)
  db.run('create table message_search_blocks (rowid integer primary key, chat text not null)')
  db.run('create table schedules (id text primary key, body text not null)')
  db.run('create table watches (id text primary key, body text not null)')
}

function insertAgent(
  db: Database,
  row: {
    id: string
    role: string
    parent?: string | null
    name: string
    folders?: string[]
    cwd?: string | null
    group?: string | null
    budget?: number | null
    turnsPerHour?: number | null
  },
): void {
  db.query(
    `insert into agents (
      id, role, parent, name, initial, color, group_name, computer, folders, cwd,
      paused, budget, turns_per_hour, created, updated
    ) values (?, ?, ?, ?, ?, 'sky', ?, 'none', ?, ?, 0, ?, ?, 1000, 1000)`,
  ).run(
    row.id,
    row.role,
    row.parent ?? null,
    row.name,
    row.name[0] ?? 'A',
    row.group ?? null,
    JSON.stringify(row.folders ?? []),
    row.cwd ?? null,
    row.budget ?? null,
    row.turnsPerHour ?? null,
  )
}

function insertChatAndEntry(db: Database, id: string, parent: string | null, cwd: string): void {
  db.query('insert into chats (id, created, cwd, kind, parent, title) values (?, 1000, ?, ?, ?, ?)').run(id, cwd, 'agent', parent, id)
  db.query('insert into entries (id, session, at, type, data) values (?, ?, 1000, ?, ?)').run(`entry-${id}`, id, 'message', '{}')
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

test('v1 to v2 converts project agents to bot and wipes internal agents, recursive descendants, disk dirs, and optional table rows', () => {
  const home = makeTempDir('sand-agents-mig-')
  const root = join(home, 'agents')
  const customCwd = makeTempDir('sand-agents-custom-cwd-')

  const db = new Database(':memory:', { strict: true })
  const ledger = createLedger(db)
  seedChatsTables(db)
  seedOptionalTables(db)
  ledger.migrate('agents', schema.slice(0, 1))

  insertAgent(db, {
    id: 'project-1',
    role: 'project',
    name: 'Apollo',
    folders: ['folder-a', 'folder-b'],
    group: 'work',
    budget: 25,
    turnsPerHour: 10,
  })
  insertAgent(db, { id: 'bot-1', role: 'bot', name: 'Harbor' })
  insertAgent(db, { id: 'sub-keep', role: 'sub', parent: 'bot-1', name: 'Scout' })
  insertAgent(db, { id: 'internal-1', role: 'internal', parent: 'project-1', name: 'QA' })
  insertAgent(db, { id: 'internal-2', role: 'internal', parent: 'internal-1', name: 'Nested QA', cwd: customCwd })
  insertAgent(db, { id: 'sub-doomed', role: 'sub', parent: 'internal-2', name: 'Leaf Sub' })

  for (const [id, parent, cwd] of [
    ['project-1', null, join(root, 'project-1')],
    ['bot-1', null, join(root, 'bot-1')],
    ['sub-keep', 'bot-1', join(root, 'sub-keep')],
    ['internal-1', 'project-1', join(root, 'internal-1')],
    ['internal-2', 'internal-1', customCwd],
    ['sub-doomed', 'internal-2', join(root, 'sub-doomed')],
    ['chat-doomed', 'internal-1', join(root, 'chat-doomed')],
  ] as const) {
    insertChatAndEntry(db, id, parent, cwd)
  }

  for (const id of ['project-1', 'internal-1', 'sub-doomed']) {
    const dir = join(root, id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'plan.md'), `plan for ${id}`)
  }
  writeFileSync(join(customCwd, 'keep.txt'), 'do not delete')

  for (const id of ['project-1', 'internal-1', 'sub-doomed', 'chat-doomed']) {
    db.query('insert into memory_entries (id, agent_id, topic, text) values (?, ?, ?, ?)').run(`m-${id}`, id, 't', 'v')
    db.query('insert into memory_history (agent_id, entry) values (?, ?)').run(id, `m-${id}`)
    db.query('insert into memory_purged (agent_id, id, at) values (?, ?, 1000)').run(id, `p-${id}`)
    db.query('insert into memory_refs (agent_id, etag) values (?, 1)').run(id)
    db.query('insert into turns (id, conversation) values (?, ?)').run(`turn-${id}`, id)
    db.query('insert into pending (id, conversation) values (?, ?)').run(`pend-${id}`, id)
    db.query('insert into receipts (owner, conversation, request) values (?, ?, ?)').run('agent', id, `req-${id}`)
    db.query('insert into provider_threads (id, conversation) values (?, ?)').run(`pt-${id}`, id)
    db.query('insert into handoffs (id, conversation) values (?, ?)').run(`ho-${id}`, id)
    db.query('insert into permission_rules (id, conversation) values (?, ?)').run(`pr-${id}`, id)
    db.query('insert into permission_decisions (id, conversation) values (?, ?)').run(`pd-${id}`, id)
    db.query('insert into permission_modes (owner, conversation) values (?, ?)').run('agent', id)
    db.query('insert into thread_starts (request, thread) values (?, ?)').run(`ts-${id}`, id)
    db.query('insert into thread_starters (thread, owner, id) values (?, ?, ?)').run(id, 'agent', 'project-1')
    db.query('insert into thread_owed (thread, pc) values (?, ?)').run(id, 'pc-1')
    db.query('insert into turn_callbacks (request_id, thread, target_id) values (?, ?, ?)').run(`cb-${id}`, id, 'bot-1')
    db.query('insert into message_search_blocks (chat) values (?)').run(id)
    const rowid = db.query<{ rowid: number }, [string]>('select rowid from message_search_blocks where chat = ?').get(id)!.rowid
    db.query('insert into message_search (rowid, text, chat) values (?, ?, ?)').run(rowid, `hello ${id}`, id)
    db.query('insert into schedules (id, body) values (?, ?)').run(`sched-${id}`, JSON.stringify({ subject: id }))
    db.query('insert into watches (id, body) values (?, ?)').run(`watch-${id}`, JSON.stringify({ subject: id, target: 'bot-1' }))
  }

  migrateAgents(ledger, root)

  const migratedProject = db
    .query<{ role: string; name: string; folders: string; group_name: string; budget: number; turns_per_hour: number }, [string]>(
      'select role, name, folders, group_name, budget, turns_per_hour from agents where id = ?',
    )
    .get('project-1')
  expect(migratedProject).toEqual({
    role: 'bot',
    name: 'Apollo',
    folders: '["folder-a","folder-b"]',
    group_name: 'work',
    budget: 25,
    turns_per_hour: 10,
  })

  const remainingAgents = db.query<{ id: string }, []>('select id from agents order by id').all().map(row => row.id)
  expect(remainingAgents).toEqual(['bot-1', 'project-1', 'sub-keep'])

  const remainingChats = db.query<{ id: string }, []>('select id from chats order by id').all().map(row => row.id)
  expect(remainingChats).toEqual(['bot-1', 'project-1', 'sub-keep'])

  const remainingEntries = db.query<{ session: string }, []>('select session from entries order by session').all().map(row => row.session)
  expect(remainingEntries).toEqual(['bot-1', 'project-1', 'sub-keep'])

  const recordedChanges = db.query<{ session: string }, []>('select session from changes order by session').all().map(row => row.session)
  expect(recordedChanges).toEqual(['chat-doomed', 'internal-1', 'internal-2', 'sub-doomed'])

  expect(existsSync(join(root, 'project-1', 'plan.md'))).toBe(true)
  expect(existsSync(join(root, 'internal-1'))).toBe(false)
  expect(existsSync(join(root, 'sub-doomed'))).toBe(false)
  expect(existsSync(join(customCwd, 'keep.txt'))).toBe(true)

  for (const [table, column] of [
    ['memory_entries', 'agent_id'],
    ['memory_history', 'agent_id'],
    ['memory_purged', 'agent_id'],
    ['memory_refs', 'agent_id'],
    ['turns', 'conversation'],
    ['pending', 'conversation'],
    ['receipts', 'conversation'],
    ['provider_threads', 'conversation'],
    ['handoffs', 'conversation'],
    ['permission_rules', 'conversation'],
    ['permission_decisions', 'conversation'],
    ['permission_modes', 'conversation'],
    ['thread_starts', 'thread'],
    ['thread_starters', 'thread'],
    ['thread_owed', 'thread'],
    ['turn_callbacks', 'thread'],
    ['message_search_blocks', 'chat'],
  ] as const) {
    const remaining = db.query<{ value: string }, []>(`select ${column} as value from ${table}`).all().map(row => row.value)
    expect(remaining).toEqual(['project-1'])
  }

  expect(db.query<{ id: string }, []>('select id from schedules').all().map(row => row.id)).toEqual(['sched-project-1'])
  expect(db.query<{ id: string }, []>('select id from watches').all().map(row => row.id)).toEqual(['watch-project-1'])
  expect(db.query<{ chat: string }, []>("select chat from message_search where message_search match 'hello'").all().length).toBe(1)

  expect(db.query<{ version: number }, []>("select version from schema where owner = 'agents'").get()?.version).toBe(schema.length)

  migrateAgents(ledger, root)
  expect(db.query<{ id: string }, []>('select id from agents order by id').all().map(row => row.id)).toEqual(['bot-1', 'project-1', 'sub-keep'])
  db.close()
})
