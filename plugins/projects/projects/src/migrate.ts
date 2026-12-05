import type { Ledger } from '@sand/ledger/contract'
import { uuid } from '@sand/util'
import type { Database } from 'bun:sqlite'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const MIGRATION_NAME = 'bots-to-projects-v1'

interface LegacyBot {
  id: string
  name: string
  domain: string
  parent: string | null
  projects: string[]
  paused: number
  budget: number | null
  turns_per_hour: number | null
  turns_per_day: number | null
  tokens_per_hour: number | null
  tokens_per_day: number | null
  created: number
  updated: number
}

interface Promoted {
  id: string
  projectId: string
  role: 'lead' | 'team'
  parentId: string | null
  leadId: string
}

interface MemoryRow {
  id: string
  kind: string
  topic: string
  text: string
  source: string
  created: number
  updated: number
  verified_at: number
  ttl_days: number | null
  supersedes: string | null
  conflicts: string | null
  status: string
  trigger_path: string | null
  trigger_hash: string | null
  tasks: string
}

interface BotJobRow {
  id: string
  bot: string
  title: string
  goal: string
  done: string
  paused: number
  created: number
  updated: number
}

interface JsonBodyRow {
  id: string
  body: string
}

function tableExists(db: Database, name: string): boolean {
  const row = db.query<{ name: string }, { name: string }>("select name from sqlite_master where type = 'table' and name = $name").get({ name })
  return row !== null
}

function columnsOf(db: Database, table: string): Set<string> {
  const rows = db.query<{ name: string }, []>(`pragma table_info(${table})`).all()
  return new Set(rows.map(row => row.name))
}

function parseProjects(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
  } catch {
    return []
  }
}

function readLegacyBots(db: Database, columns: Set<string>): LegacyBot[] {
  const col = (name: string, fallback: string) => (columns.has(name) ? name : `${fallback} as ${name}`)
  const sql = `select
    id,
    name,
    ${col('domain', "''")},
    ${col('parent', 'null')},
    ${col('projects', 'null')},
    ${col('paused', '0')},
    ${col('budget', 'null')},
    ${col('turns_per_hour', 'null')},
    ${col('turns_per_day', 'null')},
    ${col('tokens_per_hour', 'null')},
    ${col('tokens_per_day', 'null')},
    ${col('created', '0')},
    ${col('updated', '0')}
  from bots`
  const rows = db.query<Omit<LegacyBot, 'projects'> & { projects: string | null }, []>(sql).all()
  return rows.map(row => ({ ...row, projects: parseProjects(row.projects) }))
}

function backupDatabase(db: Database, home: string): void {
  const filename = db.filename
  if (!filename || filename === ':memory:' || !existsSync(filename)) return
  const backup = join(home, 'sand.db.pre-split.bak')
  if (!existsSync(backup)) copyFileSync(filename, backup)
}

function exportMemoryToMarkdown(db: Database, home: string, botId: string): void {
  if (!tableExists(db, 'memory_entries')) return
  const entries = db
    .query<{ kind: string; topic: string; text: string }, { owner: string }>(
      "select kind, topic, text from memory_entries where space = 'bot' and owner = $owner order by created asc",
    )
    .all({ owner: botId })
  if (!entries.length) return

  const dir = join(home, 'bots', botId, 'memory')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'MEMORY.md')
  const existing = existsSync(file) ? readFileSync(file, 'utf8').trimEnd() : ''
  const lines = entries.map(entry => `- **${entry.topic}** (${entry.kind}): ${entry.text}`)
  const block = ['## Migrated memory', '', ...lines].join('\n')
  const content = existing ? `${existing}\n\n${block}\n` : `${block}\n`
  writeFileSync(file, content, 'utf8')
}

function migrateJsonOwner(db: Database, table: string, botIds: Set<string>, fromOwners: string[], toOwner: string): void {
  if (!tableExists(db, table) || !botIds.size) return
  const rows = db.query<JsonBodyRow, []>(`select id, body from ${table}`).all()
  const update = db.query<unknown, { id: string; body: string }>(`update ${table} set body = $body where id = $id`)
  for (const row of rows) {
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(row.body) as Record<string, unknown>
    } catch {
      continue
    }
    const owner = typeof parsed.owner === 'string' ? parsed.owner : ''
    const subject = typeof parsed.subject === 'string' ? parsed.subject : ''
    const dataBot = parsed.data && typeof parsed.data === 'object' ? (parsed.data as { bot?: unknown }).bot : undefined
    const targetId = botIds.has(subject) ? subject : typeof dataBot === 'string' && botIds.has(dataBot) ? dataBot : undefined
    if (!targetId || !fromOwners.includes(owner)) continue
    parsed.owner = toOwner
    update.run({ id: row.id, body: JSON.stringify(parsed) })
  }
}

function migrateRoutingFile(home: string, promotedIds: Set<string>): void {
  if (!promotedIds.size) return
  const file = join(home, 'notify', 'routing.json')
  if (!existsSync(file)) return
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return
  }
  if (!Array.isArray(parsed)) return
  let changed = false
  const updated = parsed.map(entry => {
    if (entry && typeof entry === 'object') {
      const source = (entry as { source?: { owner?: string; id?: string } }).source
      if (source?.owner === 'bot' && typeof source.id === 'string' && promotedIds.has(source.id)) {
        changed = true
        return { ...entry, source: { ...source, owner: 'project' } }
      }
    }
    return entry
  })
  if (changed) writeFileSync(file, JSON.stringify(updated, null, 2), 'utf8')
}

function migrateBotAssets(db: Database, bot: LegacyBot, target: Promoted): void {
  db.query(
    `insert or ignore into project_agents (
      id, project_id, role, name, domain, parent_id, paused, budget,
      turns_per_hour, turns_per_day, tokens_per_hour, tokens_per_day, created, updated
    ) values (
      $id, $project_id, $role, $name, $domain, $parent_id, $paused, $budget,
      $turns_per_hour, $turns_per_day, $tokens_per_hour, $tokens_per_day, $created, $updated
    )`,
  ).run({
    id: bot.id,
    project_id: target.projectId,
    role: target.role,
    name: bot.name,
    domain: bot.domain,
    parent_id: target.parentId,
    paused: bot.paused,
    budget: bot.budget,
    turns_per_hour: bot.turns_per_hour,
    turns_per_day: bot.turns_per_day,
    tokens_per_hour: bot.tokens_per_hour,
    tokens_per_day: bot.tokens_per_day,
    created: bot.created,
    updated: bot.updated,
  })

  if (tableExists(db, 'chats')) {
    db.query("update chats set kind = 'project', project = $project where id = $id").run({
      id: bot.id,
      project: target.projectId,
    })
  }

  for (const table of ['permission_modes', 'permission_rules', 'permission_decisions']) {
    if (!tableExists(db, table)) continue
    db.query(`update or replace ${table} set owner = 'project' where owner = 'bot' and conversation = $id`).run({ id: bot.id })
  }

  if (tableExists(db, 'bot_jobs')) {
    const jobs = db.query<BotJobRow, { bot: string }>('select id, bot, title, goal, done, paused, created, updated from bot_jobs where bot = $bot').all({
      bot: bot.id,
    })
    const insertJob = db.query(
      `insert or ignore into project_jobs (id, agent_id, title, goal, done, paused, created, updated)
       values ($id, $agent_id, $title, $goal, 0, $paused, $created, $updated)`,
    )
    for (const job of jobs) {
      const goal = job.done ? `${job.goal}\nDone: ${job.done}` : job.goal
      insertJob.run({
        id: job.id,
        agent_id: bot.id,
        title: job.title,
        goal,
        paused: job.paused,
        created: job.created,
        updated: job.updated,
      })
    }
    db.query('delete from bot_jobs where bot = $bot').run({ bot: bot.id })
  }

  if (tableExists(db, 'memory_entries')) {
    const entries = db
      .query<MemoryRow, { owner: string }>(
        `select id, kind, topic, text, source, created, updated, verified_at, ttl_days,
                supersedes, conflicts, status, trigger_path, trigger_hash, tasks
         from memory_entries where space = 'bot' and owner = $owner`,
      )
      .all({ owner: bot.id })
    const insertEntry = db.query(
      `insert or ignore into memory_entries (
        id, space, owner, kind, topic, text, source, created, updated, verified_at,
        ttl_days, supersedes, conflicts, status, trigger_path, trigger_hash, tasks
      ) values (
        $id, 'project', $owner, $kind, $topic, $text, $source, $created, $updated, $verified_at,
        $ttl_days, $supersedes, $conflicts, $status, $trigger_path, $trigger_hash, $tasks
      )`,
    )
    for (const entry of entries) {
      insertEntry.run({ ...entry, owner: target.projectId })
    }
    db.query("delete from memory_entries where space = 'bot' and owner = $owner").run({ owner: bot.id })
  }

  db.query('delete from bots where id = $id').run({ id: bot.id })
}

function ensureMigratedLead(db: Database, projectId: string, existingLeads: Map<string, string>): string {
  const known = existingLeads.get(projectId)
  if (known) return known
  const row = db
    .query<{ id: string }, { project_id: string }>("select id from project_agents where project_id = $project_id and role = 'lead' limit 1")
    .get({ project_id: projectId })
  if (row) {
    existingLeads.set(projectId, row.id)
    return row.id
  }
  const now = Date.now()
  const id = uuid()
  db.query(
    `insert into project_agents (id, project_id, role, name, domain, parent_id, paused, budget, created, updated)
     values ($id, $project_id, 'lead', 'Project Lead', '', null, 0, null, $now, $now)`,
  ).run({ id, project_id: projectId, now })
  existingLeads.set(projectId, id)
  return id
}

function migrateBotsToProjects(ledger: Ledger, home: string): boolean {
  const { db, tx } = ledger
  const done = db.query<{ name: string }, { name: string }>('select name from project_migrations where name = $name').get({ name: MIGRATION_NAME })
  if (done) return false
  if (!tableExists(db, 'bots')) return false

  const columns = columnsOf(db, 'bots')
  if (!columns.has('projects') && !columns.has('parent')) return false

  backupDatabase(db, home)

  const allBots = readLegacyBots(db, columns)
  const topLevel = allBots.filter(bot => !bot.parent)
  const children = allBots.filter(bot => Boolean(bot.parent))

  const byProject = new Map<string, LegacyBot[]>()
  const standalone: LegacyBot[] = []

  for (const bot of topLevel) {
    if (bot.projects.length === 1) {
      const projectId = bot.projects[0]!
      const group = byProject.get(projectId)
      if (group) group.push(bot)
      else byProject.set(projectId, [bot])
    } else {
      standalone.push(bot)
    }
  }

  const promoted = new Map<string, Promoted>()
  const leadByProject = new Map<string, string>()

  for (const [projectId, group] of byProject) {
    const ordered = [...group].sort((first, second) => second.updated - first.updated || first.created - second.created || first.id.localeCompare(second.id))
    const lead = ordered[0]!
    leadByProject.set(projectId, lead.id)
    promoted.set(lead.id, { id: lead.id, projectId, role: 'lead', parentId: null, leadId: lead.id })
    for (const member of ordered.slice(1)) {
      promoted.set(member.id, { id: member.id, projectId, role: 'team', parentId: lead.id, leadId: lead.id })
    }
  }

  const promotedChildren: { bot: LegacyBot; projectId: string; parentId?: string }[] = []
  const standaloneChildren: LegacyBot[] = []

  for (const child of children) {
    const parentTarget = child.parent ? promoted.get(child.parent) : undefined
    if (parentTarget) {
      promotedChildren.push({ bot: child, projectId: parentTarget.projectId, parentId: parentTarget.leadId })
    } else if (child.projects.length === 1) {
      promotedChildren.push({ bot: child, projectId: child.projects[0]! })
    } else {
      standaloneChildren.push(child)
    }
  }

  for (const bot of [...standalone, ...standaloneChildren]) {
    exportMemoryToMarkdown(db, home, bot.id)
  }

  const botById = new Map(allBots.map(bot => [bot.id, bot]))

  tx(() => {
    for (const [id, target] of promoted) {
      migrateBotAssets(db, botById.get(id)!, target)
    }

    for (const item of promotedChildren) {
      const leadId = item.parentId ?? ensureMigratedLead(db, item.projectId, leadByProject)
      const target: Promoted = { id: item.bot.id, projectId: item.projectId, role: 'team', parentId: leadId, leadId }
      promoted.set(item.bot.id, target)
      migrateBotAssets(db, item.bot, target)
    }

    for (const bot of standalone) {
      if (bot.projects.length >= 2 && columns.has('projects')) {
        db.query("update bots set projects = '[]' where id = $id").run({ id: bot.id })
      }
    }

    for (const child of standaloneChildren) {
      if (columns.has('parent')) db.query('update bots set parent = null where id = $id').run({ id: child.id })
      if (columns.has('projects')) db.query("update bots set projects = '[]' where id = $id").run({ id: child.id })
    }

    const promotedIds = new Set(promoted.keys())
    migrateJsonOwner(db, 'schedules', promotedIds, ['bot-routines', 'bot'], 'project-routines')
    migrateJsonOwner(db, 'watches', promotedIds, ['bot-watches', 'bot'], 'project-watches')

    db.query('insert or replace into project_migrations (name, applied_at) values ($name, $at)').run({
      name: MIGRATION_NAME,
      at: Date.now(),
    })
  })

  migrateRoutingFile(home, new Set(promoted.keys()))
  return true
}

export { MIGRATION_NAME, migrateBotsToProjects }
