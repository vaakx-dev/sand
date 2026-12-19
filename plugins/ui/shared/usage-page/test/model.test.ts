import type { Limits, SourceInfo } from '@sand/accounts/contract'
import type { Wire } from '@sand/devices-contract'
import { collectScope, disposeAll, sig } from '@sand/reactive'
import { day, hour, hourKey, startOfHour, usageChanged, usageHistory, usageSummary, type UsageHistory, type UsageSummary } from '@sand/usage/contract'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { HISTORY_FRESH_MS, SUMMARY_FRESH_MS } from '../src/data/fleet'
import { flushCache, readCache, writeCache } from '../src/integrations/cache'
import { usageModel, type UsageDeps } from '../src/model'
import { pageRanges } from '../src/prefs'
import { rangeLabel } from '../src/range'
import { cacheHitRate, resolveFocusedModel } from '../src/view/spend/figures'
import { accounts, history, home, now as fixtureNow } from './forecast-fixture'

const createStorage = () => {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    key: (index: number) => [...store.keys()][index] ?? null,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
    removeItem: (key: string) => {
      store.delete(key)
    },
    clear: () => store.clear(),
  }
}

const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const makeSummary = (cost: number, bucket: 'day' | 'hour' = 'day'): UsageSummary => ({
  since: fixtureNow - day,
  until: fixtureNow,
  bucket,
  zone: 'UTC',
  total: {
    usage: { input: 1000, output: 500, cacheRead: 4000, cacheWrite: 0 },
    turns: 10,
    cost,
    billed: 0,
    unpriced: 0,
  },
  accounts,
  models: [
    {
      model: 'claude-sonnet',
      name: 'claude-sonnet',
      label: 'Claude Sonnet',
      provider: 'anthropic',
      account: accounts[0]!.key,
      usage: { input: 1000, output: 500, cacheRead: 4000, cacheWrite: 0 },
      turns: 10,
      cost,
      billed: 0,
      unpriced: 0,
    },
  ],
  periods: [
    {
      key: bucket === 'hour' ? hourKey(fixtureNow) : '2026-04-12',
      accounts: {},
      models: {
        'claude-sonnet': {
          usage: { input: 1000, output: 500, cacheRead: 4000, cacheWrite: 0 },
          turns: 10,
          cost,
          billed: 0,
          unpriced: 0,
        },
      },
    },
  ],
  projects: [],
  unpriced: [],
})

const makeHistory = (): UsageHistory => ({
  ...history,
  accounts,
})

const planSources: SourceInfo[] = [
  {
    id: 'codex',
    kind: 'codex',
    label: 'Codex',
    provider: 'openai',
    billing: 'plan',
    plan: 'Plus',
    shown: 1,
    total: 1,
    fresh: 0,
    newModels: 'show',
    search: false,
    slugs: false,
    reportsLimits: true,
  },
]

const planLimits: Limits[] = [
  {
    source: 'codex',
    updated: fixtureNow,
    windows: [{ id: 'weekly', label: 'Weekly', used: 0.3, duration: 7 * day, resetsAt: fixtureNow + 4 * day }],
  },
]

let originalStorage: Storage | undefined

beforeEach(() => {
  originalStorage = globalThis.localStorage
  Object.defineProperty(globalThis, 'localStorage', { value: createStorage(), configurable: true, writable: true })
})

afterEach(() => {
  flushCache()
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', { value: originalStorage, configurable: true, writable: true })
})

const createHarness = (overrides?: {
  now?: () => number
  onSummary?: (input: unknown, pc?: string) => Promise<UsageSummary>
  onHistory?: (input: unknown, pc?: string) => Promise<UsageHistory>
  refreshLimits?: () => Promise<void>
  changedDebounceMs?: number
}) => {
  const calls: { type: 'summary' | 'history' | 'other'; input: unknown; pc?: string }[] = []
  const listeners = new Set<(payload: void, pc: string) => void>()
  const pcsSig = sig([{ id: home, name: 'Home', home: true, online: true }])
  const limitsSig = sig<Limits[]>(planLimits)
  const sourcesSig = sig<SourceInfo[]>(planSources)

  const wire = {
    call: (req: unknown, input: unknown, pc?: string) => {
      const kind = req === usageSummary ? 'summary' : req === usageHistory ? 'history' : 'other'
      calls.push({ type: kind, input, pc })
      if (kind === 'summary') return overrides?.onSummary ? overrides.onSummary(input, pc) : Promise.resolve(makeSummary(42))
      if (kind === 'history') return overrides?.onHistory ? overrides.onHistory(input, pc) : Promise.resolve(makeHistory())
      return Promise.resolve({})
    },
    on: (event: unknown, handler: (payload: void, pc: string) => void) => {
      if (event === usageChanged) listeners.add(handler)
      return () => {
        if (event === usageChanged) listeners.delete(handler)
      }
    },
  } as unknown as Wire

  const deps: UsageDeps = {
    wire,
    pcs: () => pcsSig.get(),
    limits: () => limitsSig.get(),
    sources: () => sourcesSig.get(),
    refreshLimits: overrides?.refreshLimits ?? (() => Promise.resolve()),
    now: overrides?.now,
    changedDebounceMs: overrides?.changedDebounceMs,
  }

  const { value: model, scope } = collectScope(() => usageModel(deps))
  return {
    model,
    calls,
    pcsSig,
    emitChanged: (pc = home) => {
      for (const listener of listeners) listener(undefined, pc)
    },
    dispose: () => disposeAll(scope),
  }
}

describe('usage model', () => {
  test('plans render immediately from live sources and limits while summary and history are still pending', async () => {
    const pendingSummary = deferred<UsageSummary>()
    const pendingHistory = deferred<UsageHistory>()
    const { model, dispose } = createHarness({
      onSummary: () => pendingSummary.promise,
      onHistory: () => pendingHistory.promise,
    })
    const close = model.open()
    try {
      expect(model.usage.get()).toBeUndefined()
      expect(model.plans.get().map(plan => plan.label)).toEqual(['Codex'])
      expect(model.plans.get()[0]?.windows[0]?.label).toBe('Weekly')
      expect(model.gauges.get().length).toBe(1)

      pendingHistory.resolve(makeHistory())
      await pendingHistory.promise
      await Promise.resolve()

      expect(model.plans.get().map(plan => plan.label)).toEqual(['Antigravity', 'Codex'])
    } finally {
      close()
      dispose()
    }
  })

  test('switching range to 24h keeps previous spend visible while loading and updates once resolved', async () => {
    const pending24h = deferred<UsageSummary>()
    const { model, dispose } = createHarness({
      onSummary: input => {
        const query = input as { bucket: 'hour' | 'day' }
        return query.bucket === 'hour' ? pending24h.promise : Promise.resolve(makeSummary(120, 'day'))
      },
    })
    const close = model.open()
    try {
      await Promise.resolve()
      await Promise.resolve()
      expect(model.usage.get()?.total.cost).toBe(120)
      expect(model.spendPending.get()).toBe(false)

      expect(pageRanges).toContain('24h')
      expect(rangeLabel('24h')).toBe('24h')
      model.range.set('24h')

      expect(model.busy.get()).toBe(true)
      expect(model.spendPending.get()).toBe(true)
      expect(model.usage.get()?.total.cost).toBe(120)

      pending24h.resolve(makeSummary(18, 'hour'))
      await pending24h.promise
      await Promise.resolve()

      expect(model.busy.get()).toBe(false)
      expect(model.spendPending.get()).toBe(false)
      expect(model.usage.get()?.total.cost).toBe(18)
      expect(model.usage.get()?.bucket).toBe('hour')
    } finally {
      close()
      dispose()
    }
  })

  test('SWR freshness skips redundant RPCs across tab switches until stale or invalidated', async () => {
    let clockMs = fixtureNow
    const { model, calls, emitChanged, dispose } = createHarness({ now: () => clockMs })

    const close1 = model.open()
    await Promise.resolve()
    await Promise.resolve()
    expect(calls.filter(c => c.type === 'summary')).toHaveLength(1)
    expect(calls.filter(c => c.type === 'history')).toHaveLength(1)
    close1()

    clockMs += SUMMARY_FRESH_MS - 1_000
    const close2 = model.open()
    await Promise.resolve()
    expect(calls.filter(c => c.type === 'summary')).toHaveLength(1)
    expect(calls.filter(c => c.type === 'history')).toHaveLength(1)
    close2()

    clockMs += 2_000
    const close3 = model.open()
    await Promise.resolve()
    await Promise.resolve()
    expect(calls.filter(c => c.type === 'summary')).toHaveLength(2)
    expect(calls.filter(c => c.type === 'history')).toHaveLength(1)
    close3()

    clockMs += HISTORY_FRESH_MS
    const close4 = model.open()
    await Promise.resolve()
    await Promise.resolve()
    expect(calls.filter(c => c.type === 'summary')).toHaveLength(3)
    expect(calls.filter(c => c.type === 'history')).toHaveLength(2)
    close4()

    emitChanged(home)
    const close5 = model.open()
    await Promise.resolve()
    await Promise.resolve()
    expect(calls.filter(c => c.type === 'summary')).toHaveLength(4)
    expect(calls.filter(c => c.type === 'history')).toHaveLength(3)
    close5()
    dispose()
  })

  test('manual reload fires summary and history in parallel without waiting on slow refreshLimits, and retryPc recovers a failed PC', async () => {
    const slowLimits = deferred<void>()
    let failNext = true
    const { model, calls, dispose } = createHarness({
      refreshLimits: () => slowLimits.promise,
      onSummary: () => (failNext ? Promise.reject(new Error('timeout')) : Promise.resolve(makeSummary(55))),
    })
    const close = model.open()
    try {
      await Promise.resolve()
      await Promise.resolve()
      expect(model.notices.get()).toHaveLength(1)
      expect(model.notices.get()[0]?.failure).toBe('timeout')

      failNext = false
      model.retryPc(home)
      await Promise.resolve()
      await Promise.resolve()
      expect(model.notices.get()).toHaveLength(0)
      expect(model.usage.get()?.total.cost).toBe(55)

      const beforeReload = calls.length
      model.reload()
      expect(model.checking.get()).toBe(true)
      expect(calls.slice(beforeReload).map(call => call.type)).toEqual(['summary', 'history'])

      slowLimits.resolve()
      await slowLimits.promise
      await Bun.sleep(0)
      expect(model.checking.get()).toBe(false)
    } finally {
      close()
      dispose()
    }
  })

  test('30s clock ticks inside the same hour do not recompute gauges, while crossing the hour boundary does', async () => {
    let clockMs = startOfHour(fixtureNow) + 10 * 60_000
    const { model, dispose } = createHarness({ now: () => clockMs })
    const close = model.open()
    try {
      await Promise.resolve()
      await Promise.resolve()
      const firstGauges = model.gauges.get()
      expect(firstGauges.length).toBeGreaterThan(0)

      clockMs += 30_000
      model.now.set(clockMs)
      expect(model.gauges.get()).toBe(firstGauges)

      clockMs += hour
      model.now.set(clockMs)
      expect(model.gauges.get()).not.toBe(firstGauges)
    } finally {
      close()
      dispose()
    }
  })

  test('usage.changed bursts while open debounce into a single reload for that PC', async () => {
    const { model, calls, emitChanged, dispose } = createHarness({ changedDebounceMs: 25 })
    const close = model.open()
    try {
      await Promise.resolve()
      await Promise.resolve()
      const baseline = calls.length
      emitChanged(home)
      emitChanged(home)
      emitChanged(home)
      await Bun.sleep(60)
      expect(calls.slice(baseline).filter(c => c.type === 'summary')).toHaveLength(1)
      expect(calls.slice(baseline).filter(c => c.type === 'history')).toHaveLength(1)
    } finally {
      close()
      dispose()
    }
  })

  test('switching range away and back within 30s during an in-flight refresh does not leave busy stuck', async () => {
    let clockMs = fixtureNow
    const pendingRefresh = deferred<UsageSummary>()
    let summaryCount = 0
    const { model, dispose } = createHarness({
      now: () => clockMs,
      onSummary: input => {
        summaryCount++
        const query = input as { bucket: 'hour' | 'day' }
        if (summaryCount === 1) return Promise.resolve(makeSummary(100, 'day'))
        if (summaryCount === 2) return pendingRefresh.promise
        return Promise.resolve(makeSummary(query.bucket === 'hour' ? 15 : 100, query.bucket))
      },
    })
    const close = model.open()
    try {
      await Promise.resolve()
      await Promise.resolve()
      expect(model.busy.get()).toBe(false)
      expect(model.usage.get()?.total.cost).toBe(100)

      model.reload()
      expect(model.busy.get()).toBe(true)

      clockMs += 1_000
      model.range.set('24h')
      await Promise.resolve()
      await Promise.resolve()
      expect(model.busy.get()).toBe(false)

      clockMs += 1_000
      model.range.set('30d')
      expect(model.busy.get()).toBe(false)
      expect(model.spendPending.get()).toBe(false)

      pendingRefresh.resolve(makeSummary(999, 'day'))
      await pendingRefresh.promise
      await Promise.resolve()
      expect(model.busy.get()).toBe(false)
      expect(model.usage.get()?.total.cost).toBe(100)
    } finally {
      close()
      dispose()
    }
  })

  test('an abandoned request settling does not clobber a newer in-flight request', async () => {
    const first = deferred<UsageSummary>()
    const second = deferred<UsageSummary>()
    let count = 0
    const { model, calls, dispose } = createHarness({
      onSummary: () => {
        count++
        return count === 1 ? first.promise : second.promise
      },
    })
    const close = model.open()
    try {
      expect(calls.filter(c => c.type === 'summary')).toHaveLength(1)

      model.reload()
      expect(calls.filter(c => c.type === 'summary')).toHaveLength(2)

      first.resolve(makeSummary(10))
      await first.promise
      await Promise.resolve()

      const close2 = model.open()
      expect(calls.filter(c => c.type === 'summary')).toHaveLength(2)
      close2()

      second.resolve(makeSummary(20))
      await second.promise
      await Promise.resolve()
      expect(model.usage.get()?.total.cost).toBe(20)
    } finally {
      close()
      dispose()
    }
  })

  test('closing Usage tab during usage.changed debounce invalidates cache so reopening refreshes', async () => {
    let clockMs = fixtureNow
    const { model, calls, emitChanged, dispose } = createHarness({
      now: () => clockMs,
      changedDebounceMs: 500,
    })

    const close1 = model.open()
    await Promise.resolve()
    await Promise.resolve()
    const beforeEmitSummary = calls.filter(c => c.type === 'summary').length
    const beforeEmitHistory = calls.filter(c => c.type === 'history').length

    emitChanged(home)
    close1()

    clockMs += 1_000
    const close2 = model.open()
    await Promise.resolve()
    await Promise.resolve()
    expect(calls.filter(c => c.type === 'summary')).toHaveLength(beforeEmitSummary + 1)
    expect(calls.filter(c => c.type === 'history')).toHaveLength(beforeEmitHistory + 1)
    close2()
    dispose()
  })
})

describe('spend figures and cache', () => {
  test('resolveFocusedModel clears stale hover preview or pinned model when it disappears from series', () => {
    const series = [{ key: 'claude-sonnet' }, { key: 'gpt-5' }]
    expect(resolveFocusedModel(series, undefined, 'gemini-pro')).toEqual({ pinned: undefined, focused: undefined })
    expect(resolveFocusedModel(series, 'gemini-pro', 'gpt-5')).toEqual({ pinned: undefined, focused: 'gpt-5' })
    expect(resolveFocusedModel(series, 'claude-sonnet', 'gpt-5')).toEqual({ pinned: 'claude-sonnet', focused: 'claude-sonnet' })
  })
  test('cacheHitRate computes prompt cache hit ratio and omits when cacheRead is zero', () => {
    expect(cacheHitRate({ input: 200, output: 1000, cacheRead: 800, cacheWrite: 0 })).toBeCloseTo(0.8)
    expect(cacheHitRate({ input: 500, output: 100, cacheRead: 0, cacheWrite: 0 })).toBeUndefined()
  })

  test('cache expires entries past TTL and prunes oldest entries past LRU cap', () => {
    const valid = (v: unknown): v is { n: number } => typeof v === 'object' && v !== null && 'n' in v
    const base = 1_700_000_000_000
    for (let index = 0; index < 30; index++) {
      writeCache(`pc-${index}`, '30d|all', { at: base + index * 1000, summary: { n: index }, rev: `r${index}` })
    }
    flushCache(base + 30_000)

    expect(readCache('pc-0', '30d|all', valid, base + 30_000)).toBeUndefined()
    expect(readCache('pc-29', '30d|all', valid, base + 30_000)).toEqual({ at: base + 29_000, summary: { n: 29 }, rev: 'r29' })
    expect(readCache('pc-29', '30d|all', valid, base + 8 * day)).toBeUndefined()
  })
})
