export interface Cached<T> {
  at: number
  summary: T
  rev?: string
}

const PREFIX = 'sand.usage.summary.'
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_ENTRIES = 24
const IDLE_TIMEOUT_MS = 1500
const FALLBACK_DELAY_MS = 100

const pending = new Map<string, Cached<unknown>>()
let flushHandle: number | ReturnType<typeof setTimeout> | undefined
let flushUsesIdle = false
let pagehideBound = false

const keyOf = (pc: string, view: string) => `${PREFIX}${pc}.${view}`

const readAt = (raw: string | null): number => {
  if (!raw) return 0
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && 'at' in parsed && typeof parsed.at === 'number') return parsed.at
  } catch {}
  return 0
}

const usageEntries = (now: number) => {
  const entries: { key: string; at: number }[] = []
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (!key?.startsWith(PREFIX)) continue
      const at = readAt(localStorage.getItem(key))
      if (!at || now - at > CACHE_TTL_MS) {
        localStorage.removeItem(key)
        index--
        continue
      }
      entries.push({ key, at })
    }
  } catch {}
  return entries
}

const pruneStorage = (keepKey: string, limit: number, now: number) => {
  const entries = usageEntries(now)
  if (entries.length <= limit) return
  entries.sort((first, second) => first.at - second.at)
  let remaining = entries.length
  for (const entry of entries) {
    if (remaining <= limit) break
    if (entry.key === keepKey) continue
    try {
      localStorage.removeItem(entry.key)
      remaining--
    } catch {}
  }
}

const persistEntry = (key: string, value: Cached<unknown>, now: number) => {
  const payload = JSON.stringify(value)
  try {
    localStorage.setItem(key, payload)
    pruneStorage(key, MAX_ENTRIES, now)
    return
  } catch {}
  pruneStorage(key, Math.max(1, Math.floor(MAX_ENTRIES / 2)), now)
  try {
    localStorage.setItem(key, payload)
  } catch {
    pruneStorage(key, 0, now)
    try {
      localStorage.setItem(key, payload)
    } catch {}
  }
}

export const flushCache = (now = Date.now()) => {
  if (flushHandle !== undefined) {
    if (flushUsesIdle && typeof cancelIdleCallback === 'function') cancelIdleCallback(flushHandle as number)
    else clearTimeout(flushHandle)
    flushHandle = undefined
  }
  if (!pending.size) return
  const batch = [...pending.entries()]
  pending.clear()
  for (const [key, value] of batch) persistEntry(key, value, now)
}

const scheduleFlush = () => {
  if (!pagehideBound && typeof addEventListener === 'function') {
    pagehideBound = true
    addEventListener('pagehide', () => flushCache())
  }
  if (flushHandle !== undefined) return
  if (typeof requestIdleCallback === 'function') {
    flushUsesIdle = true
    flushHandle = requestIdleCallback(() => {
      flushHandle = undefined
      flushCache()
    }, { timeout: IDLE_TIMEOUT_MS })
    return
  }
  flushUsesIdle = false
  flushHandle = setTimeout(() => {
    flushHandle = undefined
    flushCache()
  }, FALLBACK_DELAY_MS)
}

export const readCache = <T>(pc: string, view: string, valid: (value: unknown) => value is T, now = Date.now()): Cached<T> | undefined => {
  const key = keyOf(pc, view)
  const queued = pending.get(key)
  if (queued) {
    if (now - queued.at > CACHE_TTL_MS) {
      pending.delete(key)
      return undefined
    }
    if (valid(queued.summary)) return queued as Cached<T>
    return undefined
  }
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return undefined
    const saved: unknown = JSON.parse(raw)
    if (!saved || typeof saved !== 'object' || !('at' in saved) || !('summary' in saved)) return undefined
    const { at, summary, rev } = saved as { at: unknown; summary: unknown; rev?: unknown }
    if (typeof at !== 'number' || now - at > CACHE_TTL_MS) {
      localStorage.removeItem(key)
      return undefined
    }
    return valid(summary) ? { at, summary, ...(typeof rev === 'string' && { rev }) } : undefined
  } catch {
    return undefined
  }
}

export const writeCache = <T>(pc: string, view: string, cached: Cached<T>) => {
  pending.set(keyOf(pc, view), cached)
  scheduleFlush()
}
