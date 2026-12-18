import { onMedia } from './browser'
import { Derive, derive, Sig, sig, type Effect, type SignalListener } from './core'

export type StoredValidator = (value: unknown) => boolean

function load<T>(key: string, fallback: T, valid: StoredValidator): T {
  try {
    const saved = localStorage.getItem(key)
    if (saved === null) return fallback
    const value: unknown = JSON.parse(saved)
    return valid(value) ? (value as T) : fallback
  } catch {
    return fallback
  }
}

function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {}
}

class StoredSig<T> extends Sig<T> {
  readonly key: string

  constructor(key: string, value: T) {
    super(value)
    this.key = key
  }

  override set(value: T): void {
    super.set(value)
    save(this.key, value)
  }
}

function sameType(fallback: unknown): StoredValidator {
  return value => typeof value === typeof fallback && Array.isArray(value) === Array.isArray(fallback)
}

export function stored<T>(key: string, fallback: T, valid: StoredValidator = sameType(fallback)): Sig<T> {
  return new StoredSig(key, load(key, fallback, valid))
}

export function media(query: string): Derive<boolean> {
  const matches = sig(false)
  onMedia(query, value => matches.set(value))
  return derive(() => matches.get())
}

const periods = new Map<number, ReturnType<typeof startPeriod>>()

function startPeriod(ms: number) {
  const clocks = new Set<Clock>()
  const page = typeof document === 'undefined' ? undefined : document
  let timer: ReturnType<typeof setInterval> | undefined
  const tick = () => {
    const now = Date.now()
    for (const clock of clocks) clock.set(now)
  }
  const visibility = () => {
    clearInterval(timer)
    if (page?.hidden) return
    timer = setInterval(tick, ms)
    tick()
  }
  page?.addEventListener('visibilitychange', visibility)
  visibility()
  return {
    clocks,
    stop() {
      clearInterval(timer)
      page?.removeEventListener('visibilitychange', visibility)
      periods.delete(ms)
    },
  }
}

class Clock extends Sig<number> {
  private readonly ms: number
  private period?: ReturnType<typeof startPeriod>

  constructor(ms: number) {
    super(Date.now())
    this.ms = ms
  }

  private start() {
    if (this.period) return
    this.period = periods.get(this.ms) ?? startPeriod(this.ms)
    periods.set(this.ms, this.period)
    this.period.clocks.add(this)
    this._val = Date.now()
  }

  private stop() {
    if (this.observed || !this.period) return
    this.period.clocks.delete(this)
    if (!this.period.clocks.size) this.period.stop()
    this.period = undefined
  }

  override sub(target: Effect) {
    this.start()
    super.sub(target)
  }

  override unsub(target: Effect) {
    super.unsub(target)
    if (!this.observed) queueMicrotask(() => this.stop())
  }

  override subscribe(listener: SignalListener) {
    this.start()
    const off = super.subscribe(listener)
    return () => {
      off()
      this.stop()
    }
  }

  override dispose() {
    super.dispose()
    this.stop()
  }
}

export function clock(ms = 1000): Derive<number> {
  return new Derive(new Clock(ms))
}
