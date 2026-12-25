import { type CompactUsageHistory, type CompactUsageSummary, type History, historyQuery, usageOrigins, usageQuery, type UsageQuery } from '../contract'
import type { HistorySlimQuery, UsageRollup } from './rollup'

const key = ({ since, bucket, zone, origin }: UsageQuery) => JSON.stringify([since, bucket, zone, origin])
const reply = <T extends { rev: string }>(data: T | undefined, rev?: string) => {
  if (!data) return { pending: true as const }
  return data.rev === rev ? { unchanged: true as const, rev } : data
}

export function warmUsage(rollup: UsageRollup, changed: () => void, report: (error: unknown) => void) {
  const summaries = new Map<string, CompactUsageSummary>()
  const extra = new Map<string, UsageQuery>()
  let history: CompactUsageHistory | undefined
  let forecast: History | undefined
  let stopped = false
  let running = false
  let pending = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const freshHistory = async (query: HistorySlimQuery, now = Date.now()) => {
    const result = rollup.historySlim(query)
    if (result.unchanged) return result
    const profiles = await rollup.profiles(query.since, now, () => stopped)
    return { ...result, profiles }
  }

  const update = async () => {
    const ranges = (['30d', '24h', '7d', '90d'] as const).map(usageQuery)
    await rollup.prime(Math.min(...ranges.map(range => range.since)), () => stopped)
    if (stopped) return
    const now = Date.now()
    const { since, zone } = historyQuery(now)
    const standard = [...ranges, ...usageOrigins.flatMap(origin => ranges.map(range => ({ ...range, origin })))]
    for (const query of standard) extra.delete(key(query))
    const queries = [...standard, ...extra.values()]
    const keep = new Set(queries.map(key))
    for (const id of summaries.keys()) if (!keep.has(id)) summaries.delete(id)
    let updated = false
    const result = await freshHistory({ since, zone, includeAccounts: true, ifNoneMatch: history?.rev }, now)
    if (stopped) return
    if (!result.unchanged) {
      history = result
      forecast = { since, periods: [], profiles: result.profiles }
      updated = true
    }
    for (const query of queries) {
      const id = key(query)
      if (result.unchanged && summaries.has(id)) continue
      await Bun.sleep(0)
      if (stopped) return
      const summary = rollup.summarySlim({ ...query, ifNoneMatch: summaries.get(id)?.rev })
      if (!summary.unchanged) {
        summaries.set(id, summary)
        updated = true
      }
    }
    if (updated) changed()
  }

  const schedule = (delay = 100) => {
    if (stopped) return
    if (running) {
      pending = true
      return
    }
    clearTimeout(timer)
    timer = setTimeout(() => {
      running = true
      pending = false
      void update().catch(report).finally(() => {
        running = false
        schedule(pending ? 100 : 30_000)
      })
    }, delay)
    timer.unref()
  }

  return {
    schedule,
    async fresh<T>(read: () => T | Promise<T>): Promise<T> {
      await rollup.primeSand(() => stopped)
      if (stopped) throw new Error('Usage reader stopped')
      return read()
    },
    freshHistory,
    stop() {
      stopped = true
      clearTimeout(timer)
    },
    forecast: () => forecast,
    summary(query: UsageQuery, rev?: string) {
      const id = key(query)
      const data = summaries.get(id)
      if (!data && !extra.has(id)) {
        if (extra.size >= 12) extra.delete(extra.keys().next().value!)
        extra.set(id, query)
        schedule(0)
      }
      return reply(data, rev)
    },
    history(includeAccounts: boolean, rev?: string) {
      return reply(history && !includeAccounts ? { ...history, accounts: undefined } : history, rev)
    },
  }
}
