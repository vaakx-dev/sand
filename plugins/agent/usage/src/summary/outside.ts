import type { LLM, PastTurn } from '@sand/accounts/contract'
import type { NativeSessions } from '../contract'
import { outsideTurnOf, type Turn } from './turns'

interface OutsideSources {
  llm(): LLM | undefined
  native(): NativeSessions | undefined
  changed(): void
  timeoutMs?: number
}

export interface OutsideSnapshot {
  turns: Turn[]
  revision: string
}

const FRESH_MS = 60_000
const DEFAULT_TIMEOUT_MS = 15_000
const SOFT_ABORT_SHARE = 0.85
const TIMEOUT = Symbol('outside-timeout')

interface HashState {
  h1: number
  h2: number
}

function mixNum(state: HashState, value: number): void {
  const lo = value | 0
  const hi = Math.floor(value / 4_294_967_296) | 0
  state.h1 = Math.imul(state.h1 ^ lo, 0x01000193)
  state.h2 = Math.imul(state.h2 ^ hi, 0x85ebca6b)
  state.h1 = Math.imul(state.h1 ^ hi, 0x01000193)
  state.h2 = Math.imul(state.h2 ^ lo, 0xc2b2ae35)
}

function mixStr(state: HashState, value: string | undefined): void {
  if (!value) {
    mixNum(state, 0xff)
    return
  }
  mixNum(state, value.length)
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    state.h1 = Math.imul(state.h1 ^ code, 0x01000193)
    state.h2 = Math.imul(state.h2 ^ (code + i), 0x85ebca6b)
  }
}

async function projectTurns(turns: PastTurn[]) {
  const projected: Turn[] = []
  const natives: string[] = []
  const state: HashState = { h1: 0x811c9dc5, h2: 0x9e3779b9 }
  mixNum(state, turns.length)
  for (const turn of turns) {
    if (projected.length && projected.length % 256 === 0) await Bun.sleep(0)
    projected.push(outsideTurnOf(turn))
    natives.push(turn.native)
    mixNum(state, turn.at)
    mixStr(state, turn.native)
    mixStr(state, turn.model)
    mixStr(state, turn.source)
    mixStr(state, turn.account)
    mixStr(state, turn.provider)
    mixStr(state, turn.billing)
    mixStr(state, turn.plan)
    mixStr(state, turn.pc)
    mixStr(state, turn.pcName)
    mixStr(state, turn.cwd)
    mixNum(state, turn.usage.input)
    mixNum(state, turn.usage.output)
    mixNum(state, turn.usage.cacheRead)
    mixNum(state, turn.usage.cacheWrite)
    mixNum(state, turn.usage.cacheWriteLong ?? 0)
  }
  const fingerprint = turns.length ? `${turns.length}:${(state.h1 >>> 0).toString(36)}:${(state.h2 >>> 0).toString(36)}` : undefined
  return { projected, natives, fingerprint }
}

function hashSet(values: Set<string>): string {
  const state: HashState = { h1: 0x811c9dc5, h2: 0x9e3779b9 }
  mixNum(state, values.size)
  for (const value of values) mixStr(state, value)
  return `${values.size}:${(state.h1 >>> 0).toString(36)}:${(state.h2 >>> 0).toString(36)}`
}

async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, timeoutMs: number): Promise<T | typeof TIMEOUT> {
  const controller = new AbortController()
  const softMs = Math.max(1, Math.floor(timeoutMs * SOFT_ABORT_SHARE))
  let softTimer: ReturnType<typeof setTimeout> | undefined
  let hardTimer: ReturnType<typeof setTimeout> | undefined
  try {
    softTimer = setTimeout(() => controller.abort(), softMs)
    return await Promise.race([
      run(controller.signal),
      new Promise<typeof TIMEOUT>(resolve => {
        hardTimer = setTimeout(() => {
          controller.abort()
          resolve(TIMEOUT)
        }, timeoutMs)
      }),
    ])
  } finally {
    if (softTimer !== undefined) clearTimeout(softTimer)
    if (hardTimer !== undefined) clearTimeout(hardTimer)
  }
}

class OutsideTurns {
  private past: Turn[] = []
  private natives: string[] = []
  private pastFingerprint: string | undefined
  private pastRev = 0
  private since = Number.POSITIVE_INFINITY
  private readAt = 0
  private reading = false
  private activeSince = Number.POSITIVE_INFINITY
  private pendingSince = Number.POSITIVE_INFINITY
  private cached: { pastRev: number; nativeKey: string; snapshot: OutsideSnapshot } | undefined

  constructor(private readonly sources: OutsideSources) {}

  snapshot(since: number): OutsideSnapshot {
    this.refresh(since)
    const nativeService = this.sources.native()
    if (!nativeService) {
      return this.cachedSnapshot('none', () => this.past)
    }
    if (nativeService.revision) {
      const nativeKey = `r:${nativeService.revision()}`
      return this.cachedSnapshot(nativeKey, () => {
        const inSand = nativeService.natives()
        return this.past.filter((_, index) => !inSand.has(this.natives[index]!))
      })
    }
    const inSand = nativeService.natives()
    const nativeKey = `s:${hashSet(inSand)}`
    return this.cachedSnapshot(nativeKey, () => this.past.filter((_, index) => !inSand.has(this.natives[index]!)))
  }

  turns(since: number): Turn[] {
    return this.snapshot(since).turns
  }

  private cachedSnapshot(nativeKey: string, build: () => Turn[]): OutsideSnapshot {
    if (this.cached && this.cached.pastRev === this.pastRev && this.cached.nativeKey === nativeKey) {
      return this.cached.snapshot
    }
    const snapshot: OutsideSnapshot = {
      turns: build(),
      revision: `${this.pastRev}|${nativeKey}`,
    }
    this.cached = { pastRev: this.pastRev, nativeKey, snapshot }
    return snapshot
  }

  private covers(since: number) {
    return since >= this.since && Date.now() - this.readAt < FRESH_MS
  }

  private refresh(since: number) {
    if (this.covers(since)) return
    if (this.reading) {
      if (since < this.activeSince && since < this.pendingSince) this.pendingSince = since
      return
    }
    const target = Math.min(since, this.since)
    this.reading = true
    this.activeSince = target
    void this.read(target).finally(() => {
      this.reading = false
      this.activeSince = Number.POSITIVE_INFINITY
      if (this.pendingSince < this.since) {
        const next = this.pendingSince
        this.pendingSince = Number.POSITIVE_INFINITY
        this.refresh(next)
      }
    })
  }

  private async read(since: number) {
    const pastTurns = this.sources.llm()?.pastTurns
    if (!pastTurns) {
      this.since = since
      this.readAt = Date.now()
      return
    }
    try {
      const result = await withTimeout(signal => pastTurns(since, signal), this.sources.timeoutMs ?? DEFAULT_TIMEOUT_MS)
      if (result === TIMEOUT) {
        this.readAt = Date.now()
        return
      }
      const { projected, natives, fingerprint } = await projectTurns(result)
      const changed = fingerprint !== this.pastFingerprint
      this.past = projected
      this.natives = natives
      this.pastFingerprint = fingerprint
      this.since = since
      this.readAt = Date.now()
      if (changed) {
        this.pastRev++
        this.cached = undefined
        this.sources.changed()
      }
    } catch {
      this.readAt = Date.now()
    }
  }
}

export { OutsideTurns }
