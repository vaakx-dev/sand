import type { Limits, SourceInfo } from '@sand/accounts/contract'
import type { Wire } from '@sand/devices-contract'
import { nothingAnswers } from '@sand/host-hub/contract'
import { collectScope, disposeAll, sig } from '@sand/reactive'
import {
  day,
  encodeCompactHistory,
  encodeCompactSummary,
  hour,
  hourKey,
  startOfHour,
  usageChanged,
  usageHistory,
  usageHistorySlim,
  usageSummary,
  usageSummarySlim,
  type UsageHistory,
  type UsageHistorySlimResponse,
  type UsageSummary,
  type UsageSummarySlimResponse,
} from '@sand/usage/contract'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { HISTORY_FRESH_MS, SUMMARY_FRESH_MS } from '../src/data/fleet'
import { normaliseHistory } from '../src/data/normalise'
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
  pcs?: { id: string; name: string; home: boolean; online: boolean }[]
  limits?: Limits[]
  sources?: SourceInfo[]
  onSummary?: (input: unknown, pc?: string) => Promise<UsageSummary>
  onHistory?: (input: unknown, pc?: string) => Promise<UsageHistory>
  onSummarySlim?: (input: unknown, pc?: string) => Promise<UsageSummarySlimResponse | { pending: true }>
  onHistorySlim?: (input: unknown, pc?: string) => Promise<UsageHistorySlimResponse | { pending: true }>
  refreshLimits?: () => Promise<void>
  changedDebounceMs?: number
}) => {
  const calls: { type: 'summary' | 'history' | 'other'; slim: boolean; input: unknown; pc?: string }[] = []
  const listeners = new Set<(payload: void, pc: string) => void>()
  const helloListeners = new Set<(pc: string) => void>()
  const pcsSig = sig(overrides?.pcs ?? [{ id: home, name: 'Home', home: true, online: true }])
  const limitsSig = sig<Limits[]>(overrides?.limits ?? planLimits)
  const sourcesSig = sig<SourceInfo[]>(overrides?.sources ?? planSources)

  const wire = {
    call: (req: unknown, input: unknown, pc?: string) => {
      const slim = req === usageSummarySlim || req === usageHistorySlim
      const kind = req === usageSummary || req === usageSummarySlim ? 'summary' : req === usageHistory || req === usageHistorySlim ? 'history' : 'other'
      calls.push({ type: kind, slim, input, pc })
      if (req === usageSummarySlim) {
        if (overrides?.onSummarySlim) return overrides.onSummarySlim(input, pc)
        const base = overrides?.onSummary ? overrides.onSummary(input, pc) : Promise.resolve(makeSummary(42))
        return base.then(summary => encodeCompactSummary(summary, `rev-${summary.bucket}-${summary.total.cost}`))
      }
      if (req === usageSummary) return overrides?.onSummary ? overrides.onSummary(input, pc) : Promise.resolve(makeSummary(42))
      if (req === usageHistorySlim) {
        if (overrides?.onHistorySlim) return overrides.onHistorySlim(input, pc)
        const base = overrides?.onHistory ? overrides.onHistory(input, pc) : Promise.resolve(makeHistory())
        const includeAccounts = (input as { includeAccounts?: boolean }).includeAccounts
        return base.then(hist => encodeCompactHistory(hist, 'hist-rev-1', includeAccounts))
      }
      if (req === usageHistory) return overrides?.onHistory ? overrides.onHistory(input, pc) : Promise.resolve(makeHistory())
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
    onHello: listener => {
      helloListeners.add(listener)
      return () => helloListeners.delete(listener)
    },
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
    emitHello: (pc = home) => {
      for (const listener of helloListeners) listener(pc)
    },
    dispose: () => disposeAll(scope),
  }
}

describe('usage model', () => {
  test('a PC appearing during startup does not subscribe fleet sync to its own failed reads', async () => {
    let attempts = 0
    const { model, pcsSig, calls, dispose } = createHarness({
      pcs: [],
      onSummarySlim: () => ++attempts === 1 ? Promise.reject(new Error('not ready')) : Promise.resolve(encodeCompactSummary(makeSummary(42), 'late')),
    })
    const close = model.open()
    try {
      pcsSig.set([{ id: 'new-machine', name: 'New', home: true, online: true }])
      await Bun.sleep(0)
      expect(calls.filter(call => call.type === 'summary')).toHaveLength(1)
      model.retryPc('new-machine')
      await Bun.sleep(0)
      expect(model.usage.get()?.total.cost).toBe(42)
    } finally {
      close()
      dispose()
    }
  })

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
      await Bun.sleep(0)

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
      await Bun.sleep(0)
      expect(model.usage.get()?.total.cost).toBe(120)

      expect(pageRanges).toContain('24h')
      expect(rangeLabel('24h')).toBe('24h')
      model.range.set('24h')

      expect(model.busy.get()).toBe(true)
      expect(model.usage.get()?.total.cost).toBe(120)

      pending24h.resolve(makeSummary(18, 'hour'))
      await pending24h.promise
      await Bun.sleep(0)

      expect(model.busy.get()).toBe(false)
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
    await Bun.sleep(0)
    expect(calls.filter(c => c.type === 'summary')).toHaveLength(1)
    expect(calls.filter(c => c.type === 'history')).toHaveLength(1)
    close1()

    clockMs += SUMMARY_FRESH_MS - 1_000
    const close2 = model.open()
    await Bun.sleep(0)
    expect(calls.filter(c => c.type === 'summary')).toHaveLength(1)
    expect(calls.filter(c => c.type === 'history')).toHaveLength(1)
    close2()

    clockMs += 2_000
    const close3 = model.open()
    await Bun.sleep(0)
    expect(calls.filter(c => c.type === 'summary')).toHaveLength(2)
    expect(calls.filter(c => c.type === 'history')).toHaveLength(1)
    close3()

    clockMs += HISTORY_FRESH_MS
    const close4 = model.open()
    await Bun.sleep(0)
    expect(calls.filter(c => c.type === 'summary')).toHaveLength(3)
    expect(calls.filter(c => c.type === 'history')).toHaveLength(2)
    close4()

    emitChanged(home)
    const close5 = model.open()
    await Bun.sleep(0)
    expect(calls.filter(c => c.type === 'summary')).toHaveLength(4)
    expect(calls.filter(c => c.type === 'history')).toHaveLength(3)
    close5()
    dispose()
  })

  test('only manual refresh and explicit retry bypass the server cache', async () => {
    const { model, calls, emitChanged, dispose } = createHarness({ changedDebounceMs: 0 })
    const close = model.open()
    const requests = () => calls.splice(0).map(({ type, input }) => [type, (input as { cached: boolean }).cached])
    try {
      await Bun.sleep(0)
      expect(requests()).toEqual([['summary', true], ['history', true]])
      model.reload()
      await Bun.sleep(0)
      expect(requests()).toEqual([['summary', false], ['history', false]])
      model.retryPc(home)
      await Bun.sleep(0)
      expect(requests()).toEqual([['summary', false], ['history', false]])
      emitChanged()
      await Bun.sleep(10)
      expect(requests()).toEqual([['summary', true]])
    } finally {
      close()
      dispose()
    }
  })

  test('pending reads keep stale data retryable and cold views busy until a warmed update arrives', async () => {
    const at = fixtureNow - SUMMARY_FRESH_MS - 1
    writeCache(home, '30d|all', { at, summary: makeSummary(9), rev: 'old' })
    flushCache()
    let ready = false
    const { model, calls, emitChanged, dispose } = createHarness({
      now: () => fixtureNow,
      changedDebounceMs: 0,
      sources: [],
      limits: [],
      onSummarySlim: async () => ready ? encodeCompactSummary(makeSummary(15), 'new') : { pending: true },
      onHistorySlim: async () => ready ? encodeCompactHistory(makeHistory(), 'new', true) : { pending: true },
    })
    const close = model.open()
    try {
      await Bun.sleep(0)
      expect(model.usage.get()?.total.cost).toBe(9)
      expect(model.busy.get()).toBe(false)
      expect(model.historyBusy.get()).toBe(true)
      model.range.set('7d')
      await Bun.sleep(0)
      expect(model.busy.get()).toBe(true)
      model.range.set('30d')
      await Bun.sleep(0)
      expect(calls.filter(call => call.type === 'summary')).toHaveLength(3)
      ready = true
      emitChanged()
      await Bun.sleep(10)
      expect(model.historyBusy.get()).toBe(false)
      expect(model.plans.get().length).toBeGreaterThan(0)
      expect(model.usage.get()?.total.cost).toBe(15)
    } finally {
      close()
      dispose()
    }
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
      await Bun.sleep(0)
      expect(model.notices.get()).toHaveLength(1)
      expect(model.notices.get()[0]?.failure).toBe('timeout')

      failNext = false
      model.retryPc(home)
      await Bun.sleep(0)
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
    let clock = fixtureNow
    const { model, calls, emitChanged, dispose } = createHarness({ changedDebounceMs: 25, now: () => clock })
    const close = model.open()
    try {
      await Bun.sleep(0)
      const baseline = calls.length
      clock += HISTORY_FRESH_MS - 15
      emitChanged(home)
      emitChanged(home)
      emitChanged(home)
      clock += 25
      await Bun.sleep(60)
      expect(calls.slice(baseline).filter(c => c.type === 'summary')).toHaveLength(1)
      expect(calls.slice(baseline).filter(c => c.type === 'history')).toHaveLength(1)
      for (let i = 0; i < 3; i++) {
        clock += 500
        emitChanged(home)
        await Bun.sleep(40)
      }
      expect(calls.slice(baseline).filter(c => c.type === 'summary')).toHaveLength(4)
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
      await Bun.sleep(0)
      expect(model.busy.get()).toBe(false)
      expect(model.usage.get()?.total.cost).toBe(100)

      model.reload()
      expect(model.busy.get()).toBe(true)

      clockMs += 1_000
      model.range.set('24h')
      await Bun.sleep(0)
      expect(model.busy.get()).toBe(false)

      clockMs += 1_000
      model.range.set('30d')
      expect(model.busy.get()).toBe(false)

      pendingRefresh.resolve(makeSummary(999, 'day'))
      await pendingRefresh.promise
      await Bun.sleep(0)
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
      await Bun.sleep(0)

      const close2 = model.open()
      expect(calls.filter(c => c.type === 'summary')).toHaveLength(2)
      close2()

      second.resolve(makeSummary(20))
      await second.promise
      await Bun.sleep(0)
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
    await Bun.sleep(0)
    const beforeEmitSummary = calls.filter(c => c.type === 'summary').length
    const beforeEmitHistory = calls.filter(c => c.type === 'history').length

    emitChanged(home)
    close1()

    clockMs += 1_000
    const close2 = model.open()
    await Bun.sleep(0)
    expect(calls.filter(c => c.type === 'summary')).toHaveLength(beforeEmitSummary + 1)
    expect(calls.filter(c => c.type === 'history')).toHaveLength(beforeEmitHistory + 1)
    close2()
    dispose()
  })

  test('slim protocol persists rev, sends ifNoneMatch, handles unchanged without re-writing cache, and omits accounts for non-home PCs', async () => {
    let clockMs = fixtureNow
    const remote = 'remote-pc'
    const { model, calls, dispose } = createHarness({
      now: () => clockMs,
      pcs: [
        { id: home, name: 'Home', home: true, online: true },
        { id: remote, name: 'Remote', home: false, online: true },
      ],
      onSummarySlim: (input, pc) => {
        const query = input as { ifNoneMatch?: string }
        const rev = `sum-rev-${pc}`
        if (query.ifNoneMatch === rev) return Promise.resolve({ unchanged: true, rev })
        return Promise.resolve(encodeCompactSummary(makeSummary(pc === home ? 60 : 40), rev))
      },
      onHistorySlim: (input, pc) => {
        const query = input as { ifNoneMatch?: string; includeAccounts?: boolean }
        const rev = `hist-rev-${pc}`
        if (query.ifNoneMatch === rev) return Promise.resolve({ unchanged: true, rev })
        return Promise.resolve(encodeCompactHistory(makeHistory(), rev, query.includeAccounts))
      },
    })

    const close1 = model.open()
    await Bun.sleep(0)
    expect(model.usage.get()?.total.cost).toBe(100)
    const homeHistoryCall = calls.find(c => c.type === 'history' && c.pc === home)
    const remoteHistoryCall = calls.find(c => c.type === 'history' && c.pc === remote)
    expect((homeHistoryCall?.input as { includeAccounts?: boolean }).includeAccounts).toBe(true)
    expect((remoteHistoryCall?.input as { includeAccounts?: boolean }).includeAccounts).toBe(false)

    flushCache(clockMs)
    const valid = (v: unknown): v is UsageSummary => typeof v === 'object' && v !== null && 'total' in v
    expect(readCache(home, '30d|all', valid, clockMs)?.rev).toBe(`sum-rev-${home}`)
    close1()

    let writes = 0
    const origSetItem = globalThis.localStorage.setItem.bind(globalThis.localStorage)
    globalThis.localStorage.setItem = (key: string, value: string) => {
      writes++
      origSetItem(key, value)
    }

    clockMs += SUMMARY_FRESH_MS + 1_000
    const close2 = model.open()
    await Bun.sleep(0)
    const secondSummary = calls.filter(c => c.type === 'summary' && c.pc === home).at(-1)
    expect((secondSummary?.input as { ifNoneMatch?: string }).ifNoneMatch).toBe(`sum-rev-${home}`)
    expect(model.usage.get()?.total.cost).toBe(100)
    flushCache(clockMs)
    expect(writes).toBe(0)
    close2()
    dispose()
  })

  test('mixed-version fleet falls back to legacy RPCs, caches capability, and re-probes slim on hello or reload', async () => {
    const legacy = 'old-pc'
    let upgraded = false
    const { model, calls, emitHello, dispose } = createHarness({
      pcs: [{ id: legacy, name: 'Old PC', home: true, online: true }],
      onSummarySlim: () => (upgraded ? Promise.resolve(encodeCompactSummary(makeSummary(88), 'slim-rev')) : Promise.reject(nothingAnswers('usage.summary.slim'))),
      onHistorySlim: input => {
        if (!upgraded) return Promise.reject(nothingAnswers('usage.history.slim'))
        return Promise.resolve(encodeCompactHistory(makeHistory(), 'slim-hist', (input as { includeAccounts?: boolean }).includeAccounts))
      },
      onSummary: () => Promise.resolve(makeSummary(77)),
      onHistory: () => Promise.resolve(makeHistory()),
    })

    const close = model.open()
    try {
      await Bun.sleep(0)
      expect(model.usage.get()?.total.cost).toBe(77)
      expect(model.notices.get()).toHaveLength(0)
      expect(calls.filter(c => c.type === 'summary' && c.slim)).toHaveLength(1)
      expect(calls.filter(c => c.type === 'summary' && !c.slim)).toHaveLength(1)
      expect(calls.filter(c => c.type === 'history' && c.slim)).toHaveLength(1)
      expect(calls.filter(c => c.type === 'history' && !c.slim)).toHaveLength(1)

      model.retryPc(legacy)
      await Bun.sleep(0)
      expect(calls.filter(c => c.type === 'summary' && c.slim)).toHaveLength(1)
      expect(calls.filter(c => c.type === 'summary' && !c.slim)).toHaveLength(2)
      expect(calls.filter(c => c.type === 'history' && c.slim)).toHaveLength(1)
      expect(calls.filter(c => c.type === 'history' && !c.slim)).toHaveLength(2)

      upgraded = true
      emitHello(legacy)
      model.retryPc(legacy)
      await Bun.sleep(0)
      expect(model.usage.get()?.total.cost).toBe(88)
      expect(calls.filter(c => c.type === 'summary' && c.slim)).toHaveLength(2)
      expect(calls.filter(c => c.type === 'history' && c.slim)).toHaveLength(2)
    } finally {
      close()
      dispose()
    }
  })

  test('non-home slim history with includeAccounts false remaps bare local account keys for forecast pooling', async () => {
    const remote = 'remote-pc'
    const remotePc = { id: remote, name: 'Remote', home: false, online: true }
    const since = startOfHour(fixtureNow) - 3 * day
    const remotePeriods = Array.from({ length: 72 }, (_, index) => ({
      key: hourKey(since + index * hour),
      accounts: { codex: { cost: 2, tokens: 200 }, 'codex|other-pc': { cost: 1, tokens: 50 } },
    }))
    const normalised = normaliseHistory({ since, accounts: [], periods: remotePeriods }, remotePc, id => (id === remote ? 'Remote' : undefined))
    expect(normalised.periods[0]?.accounts[`codex|${remote}`]).toEqual({ cost: 2, tokens: 200 })
    expect(normalised.periods[0]?.accounts['codex|other-pc']).toEqual({ cost: 1, tokens: 50 })
    expect(normalised.periods[0]?.accounts.codex).toBeUndefined()

    const { model, dispose } = createHarness({
      now: () => fixtureNow,
      pcs: [
        { id: home, name: 'Home', home: true, online: true },
        remotePc,
      ],
      sources: [
        {
          ...planSources[0]!,
          id: 'codex@remote',
          account: 'codex',
          pc: remote,
        },
      ],
      limits: [
        {
          source: 'codex',
          pc: remote,
          updated: fixtureNow,
          windows: [{ id: 'weekly', label: 'Weekly', used: 0.4, duration: 7 * day, resetsAt: fixtureNow + 4 * day }],
        },
      ],
      onHistorySlim: (input, pc) => {
        const query = input as { includeAccounts?: boolean }
        if (pc === remote) {
          expect(query.includeAccounts).toBe(false)
          const profiles = [{ account: 'codex', id: 'weekly', readings: [{ at: fixtureNow, used: 0.4, reset: fixtureNow + 4 * day }] }]
          return Promise.resolve(encodeCompactHistory({ since, accounts: [], periods: remotePeriods, profiles }, 'remote-rev', false))
        }
        return Promise.resolve(encodeCompactHistory({ since, accounts: [], periods: [] }, 'home-rev', true))
      },
    })

    const close = model.open()
    try {
      await Bun.sleep(0)
      const codexGauge = model.gauges.get().find(gauge => gauge.plan.kind === 'codex')
      expect(codexGauge?.window.members.map(member => member.account)).toEqual([`codex|${remote}`])
      expect(codexGauge?.forecast?.past).toMatchObject([{ at: fixtureNow, left: 0.6 }])
    } finally {
      close()
      dispose()
    }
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
