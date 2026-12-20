import { warmUsage } from './warm'
import type { LLM } from '@sand/accounts/contract'
import type { UsageQuery } from '../contract'
import type { OutsideTurns } from './outside'
import { type HistoryQueryInput, type HistorySlimQuery, type RollupSessions, type SummarySlimQuery, UsageRollup } from './rollup'

interface ServeSources {
  sessions: RollupSessions
  llm(): LLM | undefined
  outside: OutsideTurns
}

const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

const withZone = <T extends { zone: string }>(query: T): T => ({ ...query, zone: query.zone || localZone() })

function usageHandlers(sources: ServeSources, changed = () => {}, report: (error: unknown) => void = () => {}) {
  const rollup = new UsageRollup(sources)
  const warm = warmUsage(rollup, changed, report)
  return {
    warm,
    summary: (query: UsageQuery) => rollup.summary(withZone(query)),
    summarySlim: (query: SummarySlimQuery & { cached?: boolean }) => query.cached ? warm.summary(withZone(query), query.ifNoneMatch) : rollup.summarySlim(withZone(query)),
    history: (query: HistoryQueryInput) => rollup.history(withZone(query)),
    historySlim: (query: HistorySlimQuery & { cached?: boolean }) => query.cached ? warm.history(!!query.includeAccounts, query.ifNoneMatch) : rollup.historySlim(withZone(query)),
    readerSummary: (query: UsageQuery) => rollup.summary(withZone({ ...query, origin: 'sand' })),
  }
}

const summaryHandler = (sources: ServeSources) => usageHandlers(sources).summary

export { summaryHandler, usageHandlers }
