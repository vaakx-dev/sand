import type { Database } from 'bun:sqlite'
import type { Bot, BotColor, Computer } from './contract'

type Row = {
  id: string
  name: string
  initial: string
  color: string
  computer: string
  projects: string
  paused: number
  budget: number | null
  folder_id: string | null
  parent: string | null
  domain: string
  turns_per_hour: number | null
  turns_per_day: number | null
  tokens_per_hour: number | null
  tokens_per_day: number | null
  created: number
  updated: number
}

const toBot = ({ folder_id, turns_per_hour, turns_per_day, tokens_per_hour, tokens_per_day, ...row }: Row): Bot => ({
  ...row,
  folderId: folder_id,
  turnsPerHour: turns_per_hour,
  turnsPerDay: turns_per_day,
  tokensPerHour: tokens_per_hour,
  tokensPerDay: tokens_per_day,
  color: row.color as BotColor,
  computer: row.computer as Computer,
  projects: JSON.parse(row.projects),
  paused: row.paused === 1,
})

const toRow = ({ folderId, turnsPerHour, turnsPerDay, tokensPerHour, tokensPerDay, ...bot }: Bot): Row => ({
  ...bot,
  folder_id: folderId,
  turns_per_hour: turnsPerHour,
  turns_per_day: turnsPerDay,
  tokens_per_hour: tokensPerHour,
  tokens_per_day: tokensPerDay,
  projects: JSON.stringify(bot.projects),
  paused: Number(bot.paused),
})

export const createRecords = (db: Database) => {
  const all = db.query<Row, []>('select * from bots order by created')
  const one = db.query<Row, { id: string }>('select * from bots where id = $id')
  const save = db.query<unknown, Row>(
    `insert into bots (id, name, initial, color, computer, projects, paused, budget, folder_id, parent, domain,
       turns_per_hour, turns_per_day, tokens_per_hour, tokens_per_day, created, updated)
     values ($id, $name, $initial, $color, $computer, $projects, $paused, $budget, $folder_id, $parent, $domain,
       $turns_per_hour, $turns_per_day, $tokens_per_hour, $tokens_per_day, $created, $updated)
     on conflict (id) do update set name = excluded.name, initial = excluded.initial, color = excluded.color, computer = excluded.computer,
       projects = excluded.projects, paused = excluded.paused, budget = excluded.budget, folder_id = excluded.folder_id,
       parent = excluded.parent, domain = excluded.domain, turns_per_hour = excluded.turns_per_hour, turns_per_day = excluded.turns_per_day,
       tokens_per_hour = excluded.tokens_per_hour, tokens_per_day = excluded.tokens_per_day, updated = excluded.updated`,
  )
  const remove = db.query<unknown, { id: string }>('delete from bots where id = $id')

  return {
    list: () => all.all().map(toBot),
    get: (id: string) => {
      const row = one.get({ id })
      return row ? toBot(row) : undefined
    },
    save: (bot: Bot) => void save.run(toRow(bot)),
    remove: (id: string) => remove.run({ id }).changes > 0,
  }
}

export type Records = ReturnType<typeof createRecords>
