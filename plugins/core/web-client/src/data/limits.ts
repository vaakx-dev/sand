import { helloAllLimits, helloLimits, type Limits, limitsRefresh, llmLimitsWire } from '@sand/accounts/contract'
import type { Wire } from '@sand/devices-contract'
import type { Context } from 'drydock'
import { type LimitsFeed, limitsChange } from '../contract'
import { onHomeHello } from '../greeted'
import { readLimitsCache, writeLimitsCache } from '../integrations/limits-cache'

const keyOf = (limits: Limits) => `${limits.source}|${limits.pc ?? ''}`

export const createLimits = (ctx: Context, wire: Wire): LimitsFeed => {
  let limits: Limits | undefined
  const known = new Map<string, Limits>()

  for (const saved of readLimitsCache()) {
    known.set(keyOf(saved), saved)
    limits ??= saved
  }

  const mergeOne = (next: Limits | undefined): boolean => {
    if (!next || !next.windows.length) return false
    const key = keyOf(next)
    const current = known.get(key)
    if (current && current.updated > next.updated) return false
    known.set(key, next)
    limits = next
    return true
  }

  const set = (next: Limits | undefined) => {
    if (mergeOne(next)) writeLimitsCache([...known.values()])
    ctx.emit(limitsChange)
  }

  const setMany = (list: Limits[] | undefined, fallback?: Limits) => {
    let changed = false
    for (const item of list ?? []) if (mergeOne(item)) changed = true
    if (mergeOne(fallback)) changed = true
    if (changed) writeLimitsCache([...known.values()])
    ctx.emit(limitsChange)
  }

  onHomeHello(ctx, wire, () => setMany(wire.hello(helloAllLimits), wire.hello(helloLimits)))
  ctx.effect(() => wire.on(llmLimitsWire, set))
  return {
    current: () => limits,
    all: () => [...known.values()],
    refresh: async () => set(await wire.call(limitsRefresh, {})),
  }
}
