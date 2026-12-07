import type { Ledger } from '@sand/ledger/contract'
import type { Database } from 'bun:sqlite'
import { DEFAULT_DEADLINE_MINUTES, type Mode, type ModeEntry } from '../contract'
import { createDecisions } from './decisions'
import { createRules } from './rules'
import { schema } from './schema'

const LEGACY_OWNER = 'thread'

const createModes = (db: Database) => {
  const one = db.query<{ mode: Mode }, { id: string }>('select mode from permission_modes where conversation = $id order by at desc limit 1')
  const all = db.query<ModeEntry, []>('select conversation as id, mode from permission_modes order by at')
  const written = db.query(
    'insert into permission_modes (owner, conversation, mode, at) values ($owner, $id, $mode, $at) on conflict (owner, conversation) do update set mode = $mode, at = $at',
  )
  const cleaned = db.query('delete from permission_modes where conversation = $id and owner != $owner')
  return {
    get: (id: string) => one.get({ id })?.mode,
    list: () => [...new Map(all.all().map(entry => [entry.id, entry])).values()],
    set(id: string, mode: Mode) {
      written.run({ owner: LEGACY_OWNER, id, mode, at: Date.now() })
      cleaned.run({ owner: LEGACY_OWNER, id })
    },
  }
}

const createSettings = (db: Database) => {
  const read = db.query<{ value: string }, { name: string }>('select value from permission_settings where name = $name')
  const write = db.query('insert into permission_settings (name, value) values ($name, $value) on conflict (name) do update set value = $value')
  return {
    deadlineMinutes: () => Number(read.get({ name: 'deadline' })?.value ?? DEFAULT_DEADLINE_MINUTES),
    setDeadlineMinutes: (minutes: number) => void write.run({ name: 'deadline', value: String(minutes) }),
  }
}

export const openStores = (ledger: Ledger) => {
  ledger.migrate('permissions', schema)
  const { db } = ledger
  return { rules: createRules(db), decisions: createDecisions(db), modes: createModes(db), settings: createSettings(db) }
}

export type Stores = ReturnType<typeof openStores>
