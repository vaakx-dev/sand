import type { Profile } from './calibrate'
import type { AccountUsage, UsageQuery, UsageSummary, UsageTotals } from '../contract'
import { tokensOf } from '../records'
import { day, historyWeeks, startOfHour } from './hours'

export interface Spend {
  cost: number
  tokens: number
  unpriced?: boolean
}

export interface HourUsage {
  key: string
  accounts: Record<string, Spend>
}

export interface History {
  profiles?: Profile[]
  since: number
  periods: HourUsage[]
}

export interface UsageHistory extends History {
  accounts: AccountUsage[]
  rev?: string
}

const spendOf = ({ cost, usage, unpriced }: UsageTotals): Spend => ({ cost, tokens: tokensOf(usage), ...(unpriced && { unpriced: true }) })

export const historyQuery = (now: number): UsageQuery => ({
  since: startOfHour(now) - historyWeeks * 7 * day,
  bucket: 'hour',
  zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
})

export const historyOf = ({ since, accounts, periods }: Pick<UsageSummary, 'since' | 'accounts' | 'periods'>): UsageHistory => ({
  since,
  accounts,
  periods: periods.map(period => ({ key: period.key, accounts: Object.fromEntries(Object.entries(period.accounts).map(([account, totals]) => [account, spendOf(totals)])) })),
})
