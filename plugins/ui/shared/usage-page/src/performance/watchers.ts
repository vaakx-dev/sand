import type { Caller } from '@sand/host-hub/contract'
import { changeOf } from './change'
import type { PcChange, PcReport, Range } from './contract'

interface Watcher {
  range: Range
  last?: PcReport
}

interface Cached {
  at: number
  report: PcReport
}

interface Hooks {
  report(range: Range): Promise<PcReport>
  tell(caller: Caller, change: PcChange): void
  fail(error: unknown): void
  everyMs: number
  staleMs?: number
  now?: () => number
}

const DEFAULT_STALE_MS = 60_000

class Watchers {
  readonly #watching = new Map<Caller, Watcher>()
  readonly #cache = new Map<Range, Cached>()
  readonly #pending = new Map<Range, Promise<PcReport>>()
  readonly #hooks: Hooks
  #sentAt = 0

  constructor(hooks: Hooks) {
    this.#hooks = hooks
  }

  #now() {
    return this.#hooks.now ? this.#hooks.now() : Date.now()
  }

  async watch(caller: Caller, range: Range) {
    const watcher: Watcher = { range }
    this.#watching.set(caller, watcher)
    const cached = this.#cache.get(range)
    const age = cached ? this.#now() - cached.at : Infinity
    const staleMs = this.#hooks.staleMs ?? DEFAULT_STALE_MS
    if (cached && age < staleMs) {
      watcher.last = cached.report
      if (age >= this.#hooks.everyMs) void this.#refresh(range)
      return cached.report
    }
    const report = await this.#load(range)
    if (this.#watching.get(caller) === watcher) watcher.last = report
    return report
  }

  leave(caller: Caller) {
    this.#watching.delete(caller)
  }

  heard(at: number) {
    if (!this.#watching.size || at - this.#sentAt < this.#hooks.everyMs) return
    this.#sentAt = at
    void this.#reports().then(reports => this.#send(reports), this.#hooks.fail)
  }

  #load(range: Range): Promise<PcReport> {
    const existing = this.#pending.get(range)
    if (existing) return existing
    const loading = this.#hooks
      .report(range)
      .then(report => {
        this.#cache.set(range, { at: this.#now(), report })
        return report
      })
      .finally(() => {
        this.#pending.delete(range)
      })
    this.#pending.set(range, loading)
    return loading
  }

  async #refresh(range: Range) {
    try {
      const report = await this.#load(range)
      this.#send(new Map([[range, report]]))
    } catch (error) {
      this.#hooks.fail(error)
    }
  }

  async #reports() {
    const ranges = new Set([...this.#watching.values()].map(watcher => watcher.range))
    return new Map(await Promise.all([...ranges].map(async range => [range, await this.#load(range)] as const)))
  }

  #update(caller: Caller, watcher: Watcher, now: PcReport) {
    const change = watcher.last && changeOf(watcher.last, now)
    watcher.last = now
    if (change) this.#hooks.tell(caller, change)
  }

  #send(reports: Map<Range, PcReport>) {
    for (const [caller, watcher] of this.#watching) {
      const now = reports.get(watcher.range)
      if (now) this.#update(caller, watcher, now)
    }
  }
}

export { Watchers }
