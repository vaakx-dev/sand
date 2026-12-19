import type { Caller } from '@sand/host-hub/contract'
import { changeOf } from './change'
import type { PcChange, Range, Report } from './contract'
import { expand } from './series'

interface Watcher {
  range: Range
  compact: boolean
  last?: Report
}

interface Hooks {
  report(): Promise<Report>
  tell(caller: Caller, change: PcChange): void
  fail(error: unknown): void
  everyMs: number
  staleMs?: number
  now?: () => number
}

const DEFAULT_STALE_MS = 60_000

function forWatcher(report: Report, watcher: Watcher): Report {
  if (watcher.compact || 'bars' in report) return report
  const { series, ...snapshot } = report
  return { ...snapshot, bars: expand(series[watcher.range]) }
}

class Watchers {
  readonly #watching = new Map<Caller, Watcher>()
  readonly #hooks: Hooks
  #cached?: { at: number; report: Report }
  #pending?: Promise<Report>
  #sentAt = 0

  constructor(hooks: Hooks) {
    this.#hooks = hooks
  }

  #now() {
    return this.#hooks.now?.() ?? Date.now()
  }

  async watch(caller: Caller, range: Range, compact = false) {
    const previous = this.#watching.get(caller)
    const switching = previous?.last && previous.range !== range
    const watcher: Watcher = { range, compact }
    this.#watching.set(caller, watcher)
    const cached = this.#cached
    const age = cached ? this.#now() - cached.at : Infinity
    if (cached && (switching || age < (this.#hooks.staleMs ?? DEFAULT_STALE_MS))) {
      watcher.last = forWatcher(cached.report, watcher)
      if (!switching && age >= this.#hooks.everyMs) void this.#refresh()
      return watcher.last
    }
    try {
      watcher.last = forWatcher(await this.#load(), watcher)
      return watcher.last
    } catch (error) {
      if (this.#watching.get(caller) === watcher) this.leave(caller)
      throw error
    }
  }

  leave(caller: Caller) {
    this.#watching.delete(caller)
  }

  heard(at: number) {
    if (!this.#watching.size || at - this.#sentAt < this.#hooks.everyMs) return
    this.#sentAt = at
    void this.#refresh()
  }

  #load() {
    this.#pending ??= this.#hooks
      .report()
      .then(report => {
        this.#cached = { at: this.#now(), report }
        return report
      })
      .finally(() => {
        this.#pending = undefined
      })
    return this.#pending
  }

  async #refresh() {
    try {
      const report = await this.#load()
      for (const [caller, watcher] of this.#watching) {
        const next = forWatcher(report, watcher)
        const change = watcher.last && changeOf(watcher.last, next)
        watcher.last = next
        if (change) this.#hooks.tell(caller, change)
      }
    } catch (error) {
      this.#hooks.fail(error)
    }
  }
}

export { Watchers }
