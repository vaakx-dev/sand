import type { Ledger } from '@sand/ledger/contract'
import { isRecord } from '@sand/util'
import type { Limits, Plan, PlanLimits, QuotaReading } from './contract'
import { sameReset } from './contract/window'

interface LimitOptions {
  saved: Record<string, Limits>
  persist?(limits: Limits): void
  changed(all: Record<string, Limits>, found: Limits): void
  report(error: unknown): void
}

export interface PersistedLimits {
  readings(since: number): QuotaReading[]
  load(): Record<string, Limits>
  write(limits: Limits): void
}

const MIGRATIONS = [['create table if not exists limits_cache (source text primary key, payload text not null, updated integer not null)'], [
  `create table if not exists quota_readings (source text not null, windowId text not null, at integer not null, reset integer, duration integer, used real not null, scope text, primary key(source, windowId, at))`,
  `create index if not exists quota_time on quota_readings(at)`,
]]

const validLimits = (value: unknown): value is Limits =>
  isRecord(value) &&
  typeof value.source === 'string' &&
  Array.isArray(value.windows) &&
  value.windows.length > 0 &&
  typeof value.updated === 'number'

export const mergeSavedLimits = (...maps: Record<string, Limits>[]): Record<string, Limits> => {
  const merged: Record<string, Limits> = {}
  for (const map of maps) {
    for (const [source, limits] of Object.entries(map)) {
      if (!limits.windows.length) continue
      const current = merged[source]
      if (!current || limits.updated >= current.updated) merged[source] = limits
    }
  }
  return merged
}

export const createLimitsPersistence = (ledger: Ledger): PersistedLimits => {
  ledger.migrate('accounts', MIGRATIONS)
  const selectAll = ledger.db.query<{ payload: string }, []>('select payload from limits_cache')
  const upsert = ledger.db.query('insert or replace into limits_cache (source, payload, updated) values ($source, $payload, $updated)')

  const latest = ledger.db.query<QuotaReading, [string, string]>('select * from quota_readings where source = ? and windowId = ? order by at desc limit 1')
  const select = ledger.db.query<QuotaReading, [number]>('select * from quota_readings where at >= ? order by at')
  const append = ledger.db.query('insert or replace into quota_readings values (?, ?, ?, ?, ?, ?, ?)')
  const prune = ledger.db.query('delete from quota_readings where at < ?')
  const hour = 3_600_000
  const cutoff = () => Date.now() - 35 * 24 * hour
  prune.run(cutoff())
  return {
    readings: since => select.all(Math.max(cutoff(), since)),
    load() {
      const loaded: Record<string, Limits> = {}
      for (const row of selectAll.all()) {
        try {
          const parsed: unknown = JSON.parse(row.payload)
          if (validLimits(parsed)) loaded[parsed.source] = parsed
        } catch {}
      }
      return loaded
    },
    write: ledger.db.transaction((limits: Limits) => {
      upsert.run({ source: limits.source, payload: JSON.stringify(limits), updated: limits.updated })
      const { source, updated } = limits
      for (const window of limits.windows) {
        const { id, used, resetsAt = null, duration = null } = window
        const scope = window.scope ?? window.label.split(' · ')[1] ?? null
        const prior = latest.get(source, id)
        if (prior && sameReset(prior.reset, resetsAt) && prior.used === used && prior.scope === scope && prior.duration === duration && updated - prior.at < hour) continue
        append.run(source, id, updated, resetsAt, duration, used, scope)
      }
      prune.run(cutoff())
    }),
  }
}

export type LimitStore = ReturnType<typeof createLimits>

export const createLimits = ({ saved, persist, changed, report }: LimitOptions) => {
  let all = mergeSavedLimits(saved)

  const save = (source: string, found: PlanLimits) => {
    if (!found.windows.length) return
    const limits: Limits = { source, ...found, updated: Date.now() }
    all = { ...all, [source]: limits }
    try {
      persist?.(limits)
    } catch (error) {
      report(error)
    }
    changed(all, limits)
  }

  const read = async (plan: Plan, response: Response) => {
    const found = await plan.limits?.(response)
    if (found) save(plan.id, found)
  }

  const inspect = (plan: Plan | undefined) => {
    if (!plan?.limits) return undefined
    return (response: Response) => void read(plan, response).catch(report)
  }

  return { all: () => all, save, inspect }
}
