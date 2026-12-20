import type { AccountUsage, ModelUsage, PeriodUsage, UnpricedModel, UsageBucket, UsageOrigin, UsageSummary, UsageTotals } from './index'
import type { HourUsage, Spend, UsageHistory } from '../forecast/history'

export interface UsageUnchanged {
  unchanged: true
  rev: string
}

export type CompactModelRow =
  | [modelIndex: number, input: number, output: number, cacheRead: number, cacheWrite: number, turns: number, cost: number, billed: number, unpriced: number]
  | [
      modelIndex: number,
      input: number,
      output: number,
      cacheRead: number,
      cacheWrite: number,
      turns: number,
      cost: number,
      billed: number,
      unpriced: number,
      cacheWriteLong: number,
    ]

export type CompactSummaryPeriod = [key: string, rows: CompactModelRow[]]

export interface CompactUsageSummary {
  unchanged?: false
  since: number
  until: number
  bucket: UsageBucket
  zone: string
  origin?: UsageOrigin
  rev: string
  total: UsageTotals
  accounts: AccountUsage[]
  models: ModelUsage[]
  unpriced: UnpricedModel[]
  modelNames: string[]
  periods: CompactSummaryPeriod[]
}

export type CompactSpendRow =
  | [accountIndex: number, cost: number, tokens: number]
  | [accountIndex: number, cost: number, tokens: number, unpriced: 1]

export type CompactHistoryPeriod = [key: string, rows: CompactSpendRow[]]

export interface CompactUsageHistory {
  profiles?: UsageHistory['profiles']
  unchanged?: false
  since: number
  rev: string
  accounts?: AccountUsage[]
  accountKeys: string[]
  periods: CompactHistoryPeriod[]
}

export type UsageSummarySlimResponse = UsageUnchanged | CompactUsageSummary
export type UsageHistorySlimResponse = UsageUnchanged | CompactUsageHistory

function isUsageUnchanged(value: UsageUnchanged | CompactUsageSummary | CompactUsageHistory): value is UsageUnchanged {
  return value.unchanged === true
}

function encodeModelRow(index: number, totals: UsageTotals): CompactModelRow {
  const { usage, turns, cost, billed, unpriced } = totals
  if (usage.cacheWriteLong) {
    return [index, usage.input, usage.output, usage.cacheRead, usage.cacheWrite, turns, cost, billed, unpriced, usage.cacheWriteLong]
  }
  return [index, usage.input, usage.output, usage.cacheRead, usage.cacheWrite, turns, cost, billed, unpriced]
}

function decodeModelRow(row: CompactModelRow): UsageTotals {
  const [, input, output, cacheRead, cacheWrite, turns, cost, billed, unpriced, cacheWriteLong] = row
  return {
    usage: {
      input,
      output,
      cacheRead,
      cacheWrite,
      ...(cacheWriteLong ? { cacheWriteLong } : {}),
    },
    turns,
    cost,
    billed,
    unpriced,
  }
}

function encodeCompactSummary(summary: UsageSummary, rev: string): CompactUsageSummary {
  const modelIndex = new Map<string, number>()
  const modelNames: string[] = []
  const indexOf = (name: string) => {
    const existing = modelIndex.get(name)
    if (existing !== undefined) return existing
    const next = modelNames.length
    modelNames.push(name)
    modelIndex.set(name, next)
    return next
  }

  const periods: CompactSummaryPeriod[] = summary.periods.map(period => {
    const rows: CompactModelRow[] = []
    for (const [name, totals] of Object.entries(period.models)) {
      rows.push(encodeModelRow(indexOf(name), totals))
    }
    return [period.key, rows]
  })

  return {
    since: summary.since,
    until: summary.until,
    bucket: summary.bucket,
    zone: summary.zone,
    ...(summary.origin && { origin: summary.origin }),
    rev,
    total: summary.total,
    accounts: summary.accounts,
    models: summary.models,
    unpriced: summary.unpriced,
    modelNames,
    periods,
  }
}

function decodeCompactSummary(compact: CompactUsageSummary): UsageSummary {
  const periods: PeriodUsage[] = compact.periods.map(([key, rows]) => {
    const models: Record<string, UsageTotals> = {}
    for (const row of rows) {
      const name = compact.modelNames[row[0]]
      if (name !== undefined) models[name] = decodeModelRow(row)
    }
    return { key, accounts: {}, models }
  })

  return {
    since: compact.since,
    until: compact.until,
    bucket: compact.bucket,
    zone: compact.zone,
    ...(compact.origin && { origin: compact.origin }),
    rev: compact.rev,
    total: compact.total,
    accounts: compact.accounts,
    models: compact.models,
    periods,
    projects: [],
    unpriced: compact.unpriced,
  }
}

function encodeCompactHistory(history: UsageHistory, rev: string, includeAccounts = false): CompactUsageHistory {
  const accountIndex = new Map<string, number>()
  const accountKeys: string[] = []
  const indexOf = (key: string) => {
    const existing = accountIndex.get(key)
    if (existing !== undefined) return existing
    const next = accountKeys.length
    accountKeys.push(key)
    accountIndex.set(key, next)
    return next
  }

  const periods: CompactHistoryPeriod[] = history.periods.map(period => {
    const rows: CompactSpendRow[] = []
    for (const [key, spend] of Object.entries(period.accounts)) {
      const idx = indexOf(key)
      rows.push(spend.unpriced ? [idx, spend.cost, spend.tokens, 1] : [idx, spend.cost, spend.tokens])
    }
    return [period.key, rows]
  })

  return {
    since: history.since,
    profiles: history.profiles,
    rev,
    ...(includeAccounts && { accounts: history.accounts }),
    accountKeys,
    periods,
  }
}

function decodeCompactHistory(compact: CompactUsageHistory, fallbackAccounts: AccountUsage[] = []): UsageHistory {
  const periods: HourUsage[] = compact.periods.map(([key, rows]) => {
    const accounts: Record<string, Spend> = {}
    for (const row of rows) {
      const accountKey = compact.accountKeys[row[0]]
      if (accountKey !== undefined) {
        accounts[accountKey] = row[3] ? { cost: row[1], tokens: row[2], unpriced: true } : { cost: row[1], tokens: row[2] }
      }
    }
    return { key, accounts }
  })

  return {
    since: compact.since,
    rev: compact.rev,
    accounts: compact.accounts ?? fallbackAccounts,
    profiles: compact.profiles,
    periods,
  }
}

export { decodeCompactHistory, decodeCompactSummary, encodeCompactHistory, encodeCompactSummary, isUsageUnchanged }
