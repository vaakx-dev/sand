import type { PeriodUsage, UsageBucket } from '../contract'
import { grouped } from '@sand/util'
import { emptyTotals } from '../records'

const HOUR_MS = 3_600_000
const QUARTER_HOUR_MS = 900_000
const MAX_ZONES = 32
const MAX_SLOTS_PER_ZONE = 16_384

const PROBE_WINTER = Date.UTC(2026, 0, 1, 0, 0, 0)
const PROBE_SUMMER = Date.UTC(2026, 6, 1, 0, 0, 0)

interface FormattedSlot {
  day: string
  hour: string
}

interface ZoneCache {
  format: Intl.DateTimeFormat
  wholeHour: boolean
  slots: Map<number, FormattedSlot>
}

const zoneCaches = new Map<string, ZoneCache>()

function createFormatter(zone: string): Intl.DateTimeFormat {
  const options: Intl.DateTimeFormatOptions = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }
  try {
    return new Intl.DateTimeFormat('en-CA', { ...options, timeZone: zone })
  } catch {
    return new Intl.DateTimeFormat('en-CA', options)
  }
}

function detectWholeHour(zone: string): boolean {
  let minuteFormat: Intl.DateTimeFormat
  try {
    minuteFormat = new Intl.DateTimeFormat('en-US', { timeZone: zone, minute: 'numeric' })
  } catch {
    minuteFormat = new Intl.DateTimeFormat('en-US', { minute: 'numeric' })
  }
  return Number(minuteFormat.format(PROBE_WINTER)) === 0 && Number(minuteFormat.format(PROBE_SUMMER)) === 0
}

function zoneCacheFor(zone: string): ZoneCache {
  const existing = zoneCaches.get(zone)
  if (existing) return existing
  if (zoneCaches.size >= MAX_ZONES) {
    const oldest = zoneCaches.keys().next().value
    if (oldest !== undefined) zoneCaches.delete(oldest)
  }
  const created: ZoneCache = {
    format: createFormatter(zone),
    wholeHour: detectWholeHour(zone),
    slots: new Map(),
  }
  zoneCaches.set(zone, created)
  return created
}

function formatSlot(format: Intl.DateTimeFormat, at: number): FormattedSlot {
  let year = ''
  let month = ''
  let day = ''
  let hour = ''
  for (const part of format.formatToParts(at)) {
    if (part.type === 'year') year = part.value
    else if (part.type === 'month') month = part.value
    else if (part.type === 'day') day = part.value
    else if (part.type === 'hour') hour = part.value
  }
  const dayKey = `${year}-${month}-${day}`
  return { day: dayKey, hour: `${dayKey} ${hour}` }
}

function slotFor(cache: ZoneCache, at: number): FormattedSlot {
  const step = cache.wholeHour ? HOUR_MS : QUARTER_HOUR_MS
  const slot = Math.floor(at / step)
  const cached = cache.slots.get(slot)
  if (cached) return cached
  if (cache.slots.size >= MAX_SLOTS_PER_ZONE) {
    const oldest = cache.slots.keys().next().value
    if (oldest !== undefined) cache.slots.delete(oldest)
  }
  const formatted = formatSlot(cache.format, slot * step)
  cache.slots.set(slot, formatted)
  return formatted
}

function isWholeHourZone(zone: string): boolean {
  return zoneCacheFor(zone).wholeHour
}

function periodKeyOf(zone: string, bucket: UsageBucket): (at: number) => string {
  const cache = zoneCacheFor(zone)
  return bucket === 'day' ? at => slotFor(cache, at).day : at => slotFor(cache, at).hour
}

function periodBook(zone: string, bucket: UsageBucket) {
  const keyOf = periodKeyOf(zone, bucket)
  const periods = new Map<string, PeriodUsage>()

  const add = (at: number, account: string, model: string) => {
    const key = keyOf(at)
    const period = grouped(periods, key, (): PeriodUsage => ({ key, accounts: {}, models: {} }))
    return [(period.accounts[account] ??= emptyTotals()), (period.models[model] ??= emptyTotals())] as const
  }

  const finish = () => [...periods.values()].sort((a, b) => a.key.localeCompare(b.key))

  return { add, finish }
}

export { isWholeHourZone, periodBook, periodKeyOf }
