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
  nameOf?: (id: string) => string | undefined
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

const sourceAccount = (
  source: SourceInfo,
  key: string,
  pc: string,
  limits: Limits | undefined,
  nameOf?: (id: string) => string | undefined,
): PoolAccount => ({
  key,
  label: source.label,
  pcName: nameOf?.(pc) ?? limits?.pcName ?? '',
  ...(source.plan && { plan: source.plan }),
  windows: limits?.windows.map(keyedByLabel) ?? [],
  updated: limits?.updated ?? 0,
  reportsLimits: source.reportsLimits ?? true,
})

const windowsOf = (accounts: PoolAccount[]) => {
  const windows = new Map<string, PlanWindow>()
  for (const account of accounts)
    for (const window of account.windows) grouped(windows, window.id, (): PlanWindow => ({ id: window.id, label: window.label, members: [] })).members.push({ account: account.key, window })
  return [...windows.values()]
}

export const plansOf = ({ accounts, live, sources, home, nameOf }: PoolSources): Plan[] => {
  const fresh = new Map(live.filter(limits => limits.windows.length > 0).map(limits => [accountKey({ source: limits.source, pc: limits.pc ?? home }), limits]))
  const byKind = new Map<string, Plan>()
  const seenKeys = new Set<string>()
  const labelFor = (kind: string, fallback: string) =>
    sources.find(source => source.id === kind)?.label ?? sources.find(source => source.kind === kind)?.label ?? fallback

  for (const account of accounts.filter(pooled)) {
    const kind = account.kind ?? ''
    const label = labelFor(kind, account.label)
    const reportsLimits = reportsLimitsOf(account, sources, home)
    seenKeys.add(account.key)
    grouped(byKind, kind, (): Plan => ({ kind, label, provider: account.provider, accounts: [], windows: [], reportsLimits: false })).accounts.push(
      poolAccount(account, newest(account.limits, fresh.get(account.key)), reportsLimits),
    )
  }

  for (const source of sources) {
    if (source.billing !== 'plan' || !source.kind) continue
    const sourceId = source.account ?? source.id
    const pc = source.pc ?? home
    const key = accountKey({ source: sourceId, pc })
    if (seenKeys.has(key)) continue
    seenKeys.add(key)
    const kind = source.kind
    const label = labelFor(kind, source.label)
    grouped(byKind, kind, (): Plan => ({ kind, label, provider: source.provider, accounts: [], windows: [], reportsLimits: false })).accounts.push(
      sourceAccount(source, key, pc, fresh.get(key), nameOf),
    )
  }

  return [...byKind.values()].map(plan => ({
    ...plan,
    windows: windowsOf(plan.accounts),
    reportsLimits: plan.accounts.some(account => account.reportsLimits || account.windows.length > 0),
  }))
}

export const lastChecked = (plans: Plan[]) => Math.max(0, ...plans.flatMap(plan => plan.accounts.map(account => account.updated)))
