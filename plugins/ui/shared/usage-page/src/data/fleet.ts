import {
  type AccountUsage,
  decodeCompactHistory,
  decodeCompactSummary,
  historyQuery,
  isUsageUnchanged,
  usageHistory,
  usageHistorySlim,
  type UsageHistory,
  usageQuery,
  type UsageRange,
  usageSummary,
  usageSummarySlim,
  type UsageSummary,
} from '@sand/usage/contract'
import type { Wire } from '@sand/devices-contract'
import { unanswered } from '@sand/host-hub/contract'
import { errorMessage } from '@sand/util'
import { derive, sig } from '@sand/reactive'
import { readCache, writeCache, type Cached } from '../integrations/cache'
import type { PageOrigin } from '../prefs'
import type { Pc } from './types'
import { isHistory, isSummary } from './valid'

export const SUMMARY_FRESH_MS = 30_000
export const HISTORY_FRESH_MS = 60_000

export interface LoadContext<T = unknown> {
  rev?: string
  force?: boolean
  home: boolean
  previous?: T
}

export interface LoadResult<T> {
  data?: T
  rev?: string
  pending?: boolean
  unchanged?: boolean
}

export interface FleetView<T> {
  key: string
  freshMs: number
  load(wire: Wire, pc: string, context?: LoadContext<T>): Promise<T | LoadResult<T>>
  valid(value: unknown): value is T
  merge?(previous: T | undefined, incoming: T): T
}

export interface PcState<T> {
  at: number
  summary?: T
  rev?: string
  failure: string
  busy: boolean
}

const queryOf = (range: UsageRange, origin: PageOrigin) => ({ ...usageQuery(range), ...(origin !== 'all' && { origin }) })

const preserveAccountLimits = <T extends { accounts: AccountUsage[] }>(previous: T | undefined, incoming: T): T => {
  if (!previous) return incoming
  const prior = new Map(previous.accounts.flatMap(account => (account.limits?.windows.length ? [[account.key, account.limits] as const] : [])))
  if (!prior.size) return incoming
  const accounts = incoming.accounts.map(account => {
    if (account.limits?.windows.length) return account
    const kept = prior.get(account.key)
    return kept ? { ...account, limits: kept } : account
  })
  return { ...incoming, accounts }
}

const isLoadResult = <T>(value: T | LoadResult<T>): value is LoadResult<T> =>
  !!value && typeof value === 'object' && ('pending' in value || 'unchanged' in value || ('data' in value && !('accounts' in value)))

export const summaryView = (range: UsageRange, origin: PageOrigin, legacyPcs?: Set<string>): FleetView<UsageSummary> => ({
  key: `${range}|${origin}`,
  freshMs: SUMMARY_FRESH_MS,
  load: async (wire, pc, context) => {
    const query = queryOf(range, origin)
    if (legacyPcs?.has(pc)) return wire.call(usageSummary, query, pc)
    try {
      const result = await wire.call(usageSummarySlim, { ...query, cached: !context?.force, ...(context?.rev && { ifNoneMatch: context.rev }) }, pc)
      if ('pending' in result) return result
      if (isUsageUnchanged(result)) return { unchanged: true, rev: result.rev }
      return { data: decodeCompactSummary(result), rev: result.rev }
    } catch (error) {
      if (!unanswered(error)) throw error
      legacyPcs?.add(pc)
      return wire.call(usageSummary, query, pc)
    }
  },
  valid: isSummary,
  merge: preserveAccountLimits,
})

export const historyView = (legacyPcs?: Set<string>): FleetView<UsageHistory> => ({
  key: 'history',
  freshMs: HISTORY_FRESH_MS,
  load: async (wire, pc, context) => {
    const { since, zone } = historyQuery(Date.now())
    if (legacyPcs?.has(pc)) return wire.call(usageHistory, { since, zone }, pc)
    try {
      const result = await wire.call(
        usageHistorySlim,
        { since, zone, cached: !context?.force, includeAccounts: context?.home ?? true, ...(context?.rev && { ifNoneMatch: context.rev }) },
        pc,
      )
      if ('pending' in result) return result
      if (isUsageUnchanged(result)) return { unchanged: true, rev: result.rev }
      return { data: decodeCompactHistory(result, context?.previous?.accounts), rev: result.rev }
    } catch (error) {
      if (!unanswered(error)) throw error
      legacyPcs?.add(pc)
      return wire.call(usageHistory, { since, zone }, pc)
    }
  },
  valid: isHistory,
  merge: preserveAccountLimits,
})

const idle = <T>(cached?: Cached<T>): PcState<T> => ({
  at: cached?.at ?? 0,
  summary: cached?.summary,
  ...(cached?.rev && { rev: cached.rev }),
  failure: '',
  busy: false,
})

export const fleetLoader = <T>(wire: Wire, pcs: () => Pc[], view: () => FleetView<T>, now = () => Date.now()) => {
  const states = sig(new Map<string, PcState<T>>())
  const memory = new Map<string, Map<string, PcState<T>>>()
  const inFlight = new Map<string, number>()
  let activeKey = ''
  let generation = 0

  const releaseFlight = (flightKey: string, run: number) => {
    if (inFlight.get(flightKey) === run) inFlight.delete(flightKey)
  }

  const clearStaleBusy = () => {
    for (const [viewKey, bucket] of memory) {
      for (const [pcId, state] of bucket) {
        if (!state.busy || inFlight.has(`${viewKey}|${pcId}`)) continue
        bucket.set(pcId, { ...state, busy: false })
      }
    }
  }

  const bucketFor = (key: string) => {
    let bucket = memory.get(key)
    if (!bucket) {
      bucket = new Map<string, PcState<T>>()
      memory.set(key, bucket)
    }
    return bucket
  }

  const put = (key: string, id: string, patch: Partial<PcState<T>>) => {
    const bucket = bucketFor(key)
    const updated: PcState<T> = { ...(bucket.get(id) ?? idle<T>()), ...patch }
    bucket.set(id, updated)
    if (key !== activeKey) return
    const next = new Map(states.get())
    next.set(id, updated)
    states.set(next)
  }

  const seedState = (current: FleetView<T>, pc: Pc): PcState<T> => {
    const bucket = bucketFor(current.key)
    const remembered = bucket.get(pc.id)
    if (remembered) return remembered
    const seeded = idle(readCache(pc.id, current.key, current.valid, now()))
    bucket.set(pc.id, seeded)
    return seeded
  }

  const isFresh = (state: PcState<T> | undefined, freshMs: number) =>
    !!state?.summary && !state.failure && state.at > 0 && now() - state.at < freshMs

  const ask = (pc: Pc, current: FleetView<T>, force: boolean) => {
    const run = generation
    const flightKey = `${current.key}|${pc.id}`
    const existing = bucketFor(current.key).get(pc.id)
    inFlight.set(flightKey, run)
    put(current.key, pc.id, { busy: true })
    current
      .load(wire, pc.id, { home: pc.home, force, ...(existing?.summary && existing.rev && { rev: existing.rev }), ...(existing?.summary && { previous: existing.summary }) })
      .then(raw => {
        releaseFlight(flightKey, run)
        if (run !== generation) return
        const prior = bucketFor(current.key).get(pc.id)
        const at = now()
        if (isLoadResult(raw)) {
          if (raw.pending) {
            put(current.key, pc.id, { busy: !prior?.summary, failure: '' })
            return
          }
          if (raw.unchanged && prior?.summary) {
            const rev = raw.rev ?? prior.rev
            put(current.key, pc.id, { at, summary: prior.summary, ...(rev && { rev }), failure: '', busy: false })
            return
          }
          if (!raw.data) {
            put(current.key, pc.id, { busy: false })
            return
          }
          const merged = current.merge ? current.merge(prior?.summary, raw.data) : raw.data
          const cached: Cached<T> = { at, summary: merged, ...(raw.rev && { rev: raw.rev }) }
          writeCache(pc.id, current.key, cached)
          put(current.key, pc.id, { ...cached, failure: '', busy: false })
          return
        }
        const merged = current.merge ? current.merge(prior?.summary, raw) : raw
        const cached: Cached<T> = { at, summary: merged }
        writeCache(pc.id, current.key, cached)
        put(current.key, pc.id, { ...cached, failure: '', busy: false })
      })
      .catch(error => {
        releaseFlight(flightKey, run)
        if (run === generation) put(current.key, pc.id, { failure: unanswered(error) ? '' : errorMessage(error), busy: false })
      })
  }

  const sync = ({ force = false }: { force?: boolean } = {}) => {
    const current = view()
    const switched = activeKey !== current.key
    activeKey = current.key
    const list = pcs()
    const next = switched ? new Map<string, PcState<T>>() : new Map(states.get())
    let changed = switched
    for (const pc of list) {
      let state = next.get(pc.id)
      if (!state) {
        state = seedState(current, pc)
        next.set(pc.id, state)
        changed = true
      }
      const flightKey = `${current.key}|${pc.id}`
      if (!pc.online) {
        inFlight.delete(flightKey)
        if (state.busy) {
          const stopped = { ...state, busy: false }
          bucketFor(current.key).set(pc.id, stopped)
          next.set(pc.id, stopped)
          changed = true
        }
        continue
      }
      const running = inFlight.has(flightKey)
      if (!force && (running || isFresh(state, current.freshMs))) {
        if (!running && state.busy) {
          const settled = { ...state, busy: false }
          bucketFor(current.key).set(pc.id, settled)
          next.set(pc.id, settled)
          changed = true
        }
        continue
      }
      if (running) continue
      ask(pc, current, force)
    }
    if (changed) {
      const latest = bucketFor(current.key)
      for (const pc of list) {
        const currentState = latest.get(pc.id)
        if (currentState) next.set(pc.id, currentState)
      }
      states.set(next)
    }
  }

  const reload = (id: string, force = true) => {
    const current = view()
    activeKey = current.key
    const found = pcs().find(pc => pc.id === id && pc.online)
    if (!found) return
    if (!force && inFlight.has(`${current.key}|${id}`)) return
    seedState(current, found)
    ask(found, current, force)
  }

  const invalidate = (id?: string) => {
    for (const bucket of memory.values()) {
      for (const [pcId, state] of bucket) {
        if (id && pcId !== id) continue
        bucket.set(pcId, { ...state, at: 0 })
      }
    }
    const current = new Map(states.get())
    let changed = false
    for (const [pcId, state] of current) {
      if (id && pcId !== id) continue
      current.set(pcId, { ...state, at: 0 })
      changed = true
    }
    if (changed) states.set(current)
  }

  const refresh = () => {
    generation++
    inFlight.clear()
    clearStaleBusy()
    sync({ force: true })
  }

  const load = () => {
    const current = view()
    if (activeKey !== current.key) {
      generation++
      inFlight.clear()
      clearStaleBusy()
    }
    sync()
  }

  return {
    states,
    busy: derive(() => [...states.get().values()].some(state => state.busy)),
    load,
    refresh,
    reload,
    invalidate,
    sync,
  }
}

export { preserveAccountLimits }
