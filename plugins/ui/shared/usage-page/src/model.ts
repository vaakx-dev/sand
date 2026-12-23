import type { Limits, SourceInfo } from '@sand/accounts/contract'
import { pcHello, pcs, pcsChange, type Wire, type wire } from '@sand/devices-contract'
import { limits, limitsChange, models, modelsChange } from '@sand/web-client/contract'
import type { Context } from 'drydock'
import { hour, usageChanged, type UsageHistory } from '@sand/usage/contract'
import { derive, effect, pulse, scoped, sig, untrack } from '@sand/reactive'
import { joinDisposers } from '@sand/util'
import { fleetLoader, HISTORY_FRESH_MS, historyView, summaryView } from './data/fleet'
import { mergeSummaries } from './data/merge'
import { mergeHistory } from './data/merge/groups'
import { normaliseHistory } from './data/normalise'
import { gaugesOf } from './data/gauges'
import { limitsOutdated } from './data/outdated'
import { plansOf } from './data/pool'
import { priceLoader, unpricedModels } from './data/prices'
import { repricedSummary } from './data/reprice'
import type { Merged, Pc } from './data/types'
import { flushCache } from './integrations/cache'
import { allPcs, usagePrefs } from './prefs'

const CLOCK_INTERVAL_MS = 30_000
const CHANGED_DEBOUNCE_MS = 500

export interface UsageDeps {
  wire: Wire
  pcs(): Pc[]
  limits(): Limits[]
  sources(): SourceInfo[]
  refreshLimits(): Promise<void>
  onHello?: (listener: (pc: string) => void) => () => void
  now?: () => number
  changedDebounceMs?: number
}

export const usageParts = (ctx: Context<{ pcs: typeof pcs; wire: typeof wire }>): UsageDeps => {
  const changes = pulse(ctx, [limitsChange, modelsChange], [limits, models])
  const computers = pulse(ctx, [pcsChange, pcHello], [pcs])
  return {
    wire: ctx.wire,
    pcs: () => {
      computers.version.get()
      return ctx.pcs.list().map(({ id, name, home, online }) => ({ id, name, home, online }))
    },
    limits: () => {
      changes.version.get()
      return ctx.get(limits)?.all() ?? []
    },
    sources: () => {
      changes.version.get()
      return ctx.get(models)?.sources() ?? []
    },
    refreshLimits: () => ctx.get(limits)?.refresh() ?? Promise.resolve(),
    onHello: listener => ctx.on(pcHello, listener),
  }
}

export interface Notice {
  pc: Pc
  at: number
  failure: string
}

export const usageModel = (deps: UsageDeps) => {
  const getNow = deps.now ?? (() => Date.now())
  const changedDebounceMs = deps.changedDebounceMs ?? CHANGED_DEBOUNCE_MS
  const { range, origin, pc, forecast, forecastWindow } = usagePrefs()
  const signature = derive(() => JSON.stringify(deps.pcs()))
  const pcs = derive(() => {
    signature.get()
    return untrack(deps.pcs)
  })
  const legacySummaryPcs = new Set<string>()
  const legacyHistoryPcs = new Set<string>()
  const fleet = fleetLoader(
    deps.wire,
    () => pcs.get(),
    () => summaryView(range.get(), origin.get(), legacySummaryPcs),
    getNow,
  )
  const history = fleetLoader(
    deps.wire,
    () => pcs.get(),
    () => historyView(legacyHistoryPcs),
    getNow,
  )
  const checking = sig(false)
  const refreshFailed = sig(false)
  const now = sig(getNow())
  const pendingChanged = new Map<string, ReturnType<typeof setTimeout>>()
  const pendingHistory = new Map<string, ReturnType<typeof setTimeout>>()
  let openCount = 0

  const scheduleHistory = (machine: string) => {
    if (pendingHistory.has(machine)) return
    const last = history.states.get().get(machine)?.at ?? 0
    const wait = Math.max(changedDebounceMs, last + HISTORY_FRESH_MS - getNow())
    pendingHistory.set(machine, setTimeout(() => {
      pendingHistory.delete(machine)
      if (!openCount) return
      const state = history.states.get().get(machine)
      if (state?.at && getNow() - state.at < HISTORY_FRESH_MS) return scheduleHistory(machine)
      history.reload(machine, false)
    }, wait))
  }

  const clearPendingChanged = () => {
    for (const timer of pendingChanged.values()) clearTimeout(timer)
    pendingChanged.clear()
    for (const timer of pendingHistory.values()) clearTimeout(timer)
    pendingHistory.clear()
  }

  scoped(() => {
    clearPendingChanged()
    flushCache()
  })
  if (deps.onHello) {
    scoped(
      deps.onHello(id => {
        legacySummaryPcs.delete(id)
        legacyHistoryPcs.delete(id)
      }),
    )
  }
  effect(() =>
    deps.wire.on(
      usageChanged,
      (_, machine) => {
        if (!openCount) {
          fleet.invalidate(machine)
          history.invalidate(machine)
          return
        }
        scheduleHistory(machine)
        const existing = pendingChanged.get(machine)
        if (existing) clearTimeout(existing)
        pendingChanged.set(
          machine,
          setTimeout(() => {
            pendingChanged.delete(machine)
            if (!openCount) return
            fleet.reload(machine, false)
          }, changedDebounceMs),
        )
      },
      { from: 'all' },
    ),
  )

  const nameOf = (id: string) => pcs.get().find(machine => machine.id === id)?.name
  const home = derive(() => pcs.get().find(machine => machine.home))

  const selected = derive(() => {
    const list = pcs.get()
    const wanted = pc.get()
    return wanted !== allPcs && list.some(machine => machine.id === wanted) ? list.filter(machine => machine.id === wanted) : list
  })

  const parts = derive(() => {
    const states = fleet.states.get()
    return selected.get().flatMap(machine => {
      const summary = states.get(machine.id)?.summary
      return summary ? [{ pc: machine, summary }] : []
    })
  })

  const histories = derive(() => {
    const states = history.states.get()
    return new Map(
      pcs.get().flatMap((machine): [string, UsageHistory][] => {
        const found = states.get(machine.id)?.summary
        return found ? [[machine.id, normaliseHistory(found, machine, nameOf)]] : []
      }),
    )
  })

  const reloads = sig(0)
  const unpriced = derive(() => unpricedModels(parts.get().map(({ summary }) => summary)))
  const { prices, failure: priceFailure } = priceLoader(
    deps.wire,
    () => unpriced.get(),
    () => reloads.get(),
  )

  const currentUsage = derive(() => {
    const list = parts.get().map(({ pc, summary }) => ({ pc, summary: repricedSummary(summary, prices.get()) }))
    return list.length ? mergeSummaries(list) : undefined
  })

  let keptUsage: Merged | undefined
  const usage = derive(() => {
    const next = currentUsage.get()
    if (next) {
      keptUsage = next
      return next
    }
    if (fleet.busy.get()) return keptUsage
    keptUsage = undefined
    return undefined
  })

  const merged = derive(() => {
    const list = [...histories.get().values()]
    return list.length ? mergeHistory(list) : undefined
  })

  const plans = derive(() => {
    const self = home.get()
    const homeId = self?.id ?? ''
    const own = self && histories.get().get(self.id)
    return plansOf({
      accounts: own?.accounts ?? [],
      live: deps.limits(),
      sources: deps.sources(),
      home: homeId,
      nameOf,
    })
  })

  const forecastHour = derive(() => Math.floor(now.get() / hour))
  const gauges = derive(() => {
    forecastHour.get()
    return gaugesOf(plans.get(), merged.get(), untrack(() => now.get()))
  })

  const notices = derive(() => {
    const summaryStates = fleet.states.get()
    const historyStates = history.states.get()
    return selected.get().flatMap((machine): Notice[] => {
      const summaryState = summaryStates.get(machine.id)
      const historyState = historyStates.get(machine.id)
      const failure = summaryState?.failure || historyState?.failure || (machine.home ? priceFailure.get() : '')
      if (machine.online && !failure) return []
      return [{ pc: machine, at: summaryState?.summary ? summaryState.at : 0, failure: machine.online ? failure : '' }]
    })
  })

  const checkWith = () => {
    if (checking.get()) return
    checking.set(true)
    refreshFailed.set(false)
    void deps
      .refreshLimits()
      .then(() => {
        refreshFailed.set(false)
      })
      .catch(() => {
        refreshFailed.set(true)
      })
      .finally(() => checking.set(false))
  }

  const refresh = () => {
    reloads.set(reloads.get() + 1)
    fleet.refresh()
    history.refresh()
  }

  const reload = () => {
    legacySummaryPcs.clear()
    legacyHistoryPcs.clear()
    refresh()
    checkWith()
  }

  const retryPc = (id: string) => {
    fleet.reload(id)
    history.reload(id)
    if (home.get()?.id === id && priceFailure.get()) reloads.set(reloads.get() + 1)
  }

  const checkOutdated = () => {
    if (limitsOutdated({ limits: deps.limits(), sources: deps.sources(), now: getNow() })) {
      void deps.refreshLimits().catch(() => refreshFailed.set(true))
    }
  }

  const homeOnline = derive(() => !!home.get()?.online)

  const open = () => {
    openCount++
    now.set(getNow())
    const timer = setInterval(() => now.set(getNow()), CLOCK_INTERVAL_MS)
    fleet.sync()
    history.sync()
    if (homeOnline.get()) checkOutdated()
    const stopRange = range.subscribe(() => fleet.load())
    const stopOrigin = origin.subscribe(() => fleet.load())
    const stopPcs = pcs.subscribe(() => untrack(() => {
      fleet.sync()
      history.sync()
    }))
    const stopHome = homeOnline.subscribe(() => {
      if (homeOnline.get()) untrack(checkOutdated)
    })
    return joinDisposers(
      () => {
        openCount = Math.max(0, openCount - 1)
        clearInterval(timer)
        if (!openCount) {
          for (const machine of pendingChanged.keys()) fleet.invalidate(machine)
          for (const machine of pendingHistory.keys()) history.invalidate(machine)
          clearPendingChanged()
        }
      },
      stopRange,
      stopOrigin,
      stopPcs,
      stopHome,
    )
  }

  return {
    range,
    origin,
    pc,
    forecast,
    forecastWindow,
    checking,
    refreshFailed,
    now,
    usage,
    plans,
    gauges,
    notices,
    busy: fleet.busy,
    historyBusy: history.busy,
    pcs,
    open,
    reload,
    retryPc,
  }
}

export type UsageModel = ReturnType<typeof usageModel>
