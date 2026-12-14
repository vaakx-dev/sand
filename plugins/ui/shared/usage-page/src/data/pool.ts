import type { Limits, LimitWindow, SourceInfo } from '@sand/accounts/contract'
import { accountKey, type AccountUsage, type Member } from '@sand/usage/contract'
import { grouped } from '@sand/util'

export interface PoolAccount {
  key: string
  label: string
  pcName: string
  plan?: string
  windows: LimitWindow[]
  updated: number
  reportsLimits: boolean
}

export interface PlanWindow {
  id: string
  label: string
  members: Member[]
}

export interface Plan {
  kind: string
  label: string
  provider: string
  accounts: PoolAccount[]
  windows: PlanWindow[]
  reportsLimits: boolean
}

interface PoolSources {
  accounts: AccountUsage[]
  live: Limits[]
  sources: SourceInfo[]
  home: string
}

const pooled = (account: AccountUsage) => account.billing === 'plan' && !!account.kind

const validLimits = (limits?: Limits) => (limits?.windows.length ? limits : undefined)

const newest = (saved?: Limits, live?: Limits) => {
  const kept = validLimits(saved)
  const fresh = validLimits(live)
  if (!kept) return fresh
  if (!fresh) return kept
  return fresh.updated > kept.updated ? fresh : kept
}

const keyedByLabel = (window: LimitWindow): LimitWindow => ({ ...window, id: window.label })

const reportsLimitsOf = (account: AccountUsage, sources: SourceInfo[], home: string): boolean => {
  if (account.reportsLimits !== undefined) return account.reportsLimits
  const match = sources.find(source => (source.account ?? source.id) === account.source && (source.pc ?? home) === (account.pc ?? home))
  if (match?.reportsLimits !== undefined) return match.reportsLimits
  return true
}

const poolAccount = (account: AccountUsage, limits: Limits | undefined, reportsLimits: boolean): PoolAccount => ({
  key: account.key,
  label: account.label,
  pcName: account.pcName ?? '',
  ...(account.plan && { plan: account.plan }),
  windows: limits?.windows.map(keyedByLabel) ?? [],
  updated: limits?.updated ?? 0,
  reportsLimits,
})

const windowsOf = (accounts: PoolAccount[]) => {
  const windows = new Map<string, PlanWindow>()
  for (const account of accounts)
    for (const window of account.windows) grouped(windows, window.id, (): PlanWindow => ({ id: window.id, label: window.label, members: [] })).members.push({ account: account.key, window })
  return [...windows.values()]
}

export const plansOf = ({ accounts, live, sources, home }: PoolSources): Plan[] => {
  const fresh = new Map(live.filter(limits => limits.windows.length > 0).map(limits => [accountKey({ source: limits.source, pc: limits.pc ?? home }), limits]))
  const byKind = new Map<string, Plan>()
  for (const account of accounts.filter(pooled)) {
    const kind = account.kind ?? ''
    const label = sources.find(source => source.id === kind)?.label ?? account.label
    const reportsLimits = reportsLimitsOf(account, sources, home)
    grouped(byKind, kind, (): Plan => ({ kind, label, provider: account.provider, accounts: [], windows: [], reportsLimits: false })).accounts.push(
      poolAccount(account, newest(account.limits, fresh.get(account.key)), reportsLimits),
    )
  }
  return [...byKind.values()].map(plan => ({
    ...plan,
    windows: windowsOf(plan.accounts),
    reportsLimits: plan.accounts.some(account => account.reportsLimits || account.windows.length > 0),
  }))
}

export const lastChecked = (plans: Plan[]) => Math.max(0, ...plans.flatMap(plan => plan.accounts.map(account => account.updated)))
