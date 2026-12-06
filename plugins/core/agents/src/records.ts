import type { Effort, Speed } from '@sand/accounts/contract'
import type { Database } from 'bun:sqlite'
import type { Agent, AgentRole, BotColor, Computer } from './contract'

type Row = {
  id: string
  role: string
  parent: string | null
  name: string
  initial: string
  color: string
  group_name: string | null
  computer: string
  folders: string
  cwd: string | null
  paused: number
  budget: number | null
  turns_per_hour: number | null
  turns_per_day: number | null
  tokens_per_hour: number | null
  tokens_per_day: number | null
  model: string | null
  effort: string | null
  speed: string | null
  created: number
  updated: number
}

interface AgentRecords {
  list(): Agent[]
  get(id: string): Agent | undefined
  save(agent: Agent): void
  remove(id: string): boolean
}

const COLUMNS = [
  'id',
  'role',
  'parent',
  'name',
  'initial',
  'color',
  'group_name',
  'computer',
  'folders',
  'cwd',
  'paused',
  'budget',
  'turns_per_hour',
  'turns_per_day',
  'tokens_per_hour',
  'tokens_per_day',
  'model',
  'effort',
  'speed',
  'created',
  'updated',
].join(', ')

function parseFolders(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function toAgent(row: Row): Agent {
  return {
    id: row.id,
    role: row.role as AgentRole,
    ...(row.parent !== null && { parent: row.parent }),
    name: row.name,
    initial: row.initial,
    color: row.color as BotColor,
    ...(row.group_name !== null && { group: row.group_name }),
    computer: row.computer as Computer,
    folders: parseFolders(row.folders),
    ...(row.cwd !== null && { cwd: row.cwd }),
    paused: row.paused === 1,
    budget: row.budget,
    turnsPerHour: row.turns_per_hour,
    turnsPerDay: row.turns_per_day,
    tokensPerHour: row.tokens_per_hour,
    tokensPerDay: row.tokens_per_day,
    model: row.model,
    effort: row.effort as Effort | null,
    speed: row.speed as Speed | null,
    created: row.created,
    updated: row.updated,
  }
}

function toRow(agent: Agent): Row {
  return {
    id: agent.id,
    role: agent.role,
    parent: agent.parent ?? null,
    name: agent.name,
    initial: agent.initial,
    color: agent.color,
    group_name: agent.group ?? null,
    computer: agent.computer,
    folders: JSON.stringify(agent.folders),
    cwd: agent.cwd ?? null,
    paused: Number(agent.paused),
    budget: agent.budget,
    turns_per_hour: agent.turnsPerHour,
    turns_per_day: agent.turnsPerDay,
    tokens_per_hour: agent.tokensPerHour,
    tokens_per_day: agent.tokensPerDay,
    model: agent.model,
    effort: agent.effort,
    speed: agent.speed,
    created: agent.created,
    updated: agent.updated,
  }
}

function createRecords(db: Database): AgentRecords {
  const all = db.query<Row, []>(`select ${COLUMNS} from agents order by created`)
  const one = db.query<Row, { id: string }>(`select ${COLUMNS} from agents where id = $id`)
  const save = db.query<unknown, Row>(
    `insert into agents (${COLUMNS})
     values ($id, $role, $parent, $name, $initial, $color, $group_name, $computer, $folders, $cwd,
       $paused, $budget, $turns_per_hour, $turns_per_day, $tokens_per_hour, $tokens_per_day,
       $model, $effort, $speed, $created, $updated)
     on conflict (id) do update set
       role = excluded.role,
       parent = excluded.parent,
       name = excluded.name,
       initial = excluded.initial,
       color = excluded.color,
       group_name = excluded.group_name,
       computer = excluded.computer,
       folders = excluded.folders,
       cwd = excluded.cwd,
       paused = excluded.paused,
       budget = excluded.budget,
       turns_per_hour = excluded.turns_per_hour,
       turns_per_day = excluded.turns_per_day,
       tokens_per_hour = excluded.tokens_per_hour,
       tokens_per_day = excluded.tokens_per_day,
       model = excluded.model,
       effort = excluded.effort,
       speed = excluded.speed,
       updated = excluded.updated`,
  )
  const remove = db.query<unknown, { id: string }>('delete from agents where id = $id')

  return {
    list: () => all.all().map(toAgent),
    get: id => {
      const row = one.get({ id })
      return row ? toAgent(row) : undefined
    },
    save: agent => void save.run(toRow(agent)),
    remove: id => remove.run({ id }).changes > 0,
  }
}

export { createRecords, type AgentRecords }
