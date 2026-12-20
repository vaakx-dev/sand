import { type LimitWindow, type QuotaReading, sameReset } from '@sand/accounts/contract'
import { day, hour, paceOf, startOfHour, type Pace } from './hours'

export interface Activity {
  at: number
  model: string
  cost: number
  tokens: number
}

export interface Observation {
  at: number
  used: number
  reset: number | null
  estimated?: boolean
}

export interface Profile {
  account: string
  id: string
  readings: Observation[]
  pace?: Pace
}

const matches = (model: string, scope: string | null) => {
  if (!scope) return true
  const compact = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '')
  const name = compact(model.split('/').at(-1)!)
  return scope.toLowerCase().replace(/ models?$/, '').split(/ and | or |[,/+&]/).map(compact).some(part => !!part && name.includes(part))
}

export function settledReading(previous: Observation | undefined, reading: Observation): Observation {
  if (!previous || reading.at - previous.at > 2 * hour || !sameReset(previous.reset, reading.reset)) return reading
  const drop = previous.used - reading.used
  return drop > 0 && drop <= 0.01 + 1e-9 ? { ...reading, used: previous.used } : reading
}

const beyondRounding = (used: number) => used >= 0.02 - 1e-9

const calibration = (readings: Observation[], events: Activity[], measure: (event: Activity) => number, now: number) => {
  let first: Observation | undefined
  let previous: Observation | undefined
  let index = 0
  let spend = 0
  let usage = 0
  let weight = 0
  let errors = 0
  const finish = () => {
    if (!first || !previous || !spend) return
    const delta = previous.used - first.used
    if (!beyondRounding(delta)) return
    const w = 2 ** (-(now - previous.at) / (14 * day))
    usage += delta * w
    weight += spend * w
    errors += (0.01 * w) ** 2
  }
  for (const reading of readings) {
    const fresh = previous && reading.reset !== null && sameReset(previous.reset, reading.reset) &&
      reading.used >= previous.used && reading.at - previous.at <= 2 * hour && reading.at < reading.reset
    if (!fresh) {
      finish()
      spend = 0
      first = reading
    }
    while (index < events.length && events[index]!.at <= reading.at) {
      if (fresh) spend += measure(events[index]!)
      index++
    }
    previous = reading
  }
  finish()
  return weight ? { ratio: usage / weight, rounding: Math.sqrt(errors) / usage, usage } : undefined
}

interface Rate {
  ratio: number
  rounding: number
}

const blendRates = (measured: (Rate & { usage: number }) | undefined, anchor: Rate | undefined) => {
  if (!measured) return anchor
  if (!anchor) return measured
  const confidence = Math.min(1, measured.usage / 0.04)
  return {
    ratio: measured.ratio * confidence + anchor.ratio * (1 - confidence),
    rounding: measured.rounding * confidence + anchor.rounding * (1 - confidence),
  }
}

const backfill = (first: Observation, since: number, duration: number, events: Activity[], usage: (event: Activity) => number) => {
  const points: Observation[] = []
  if (first.reset === null) return points
  const step = Math.min(hour, duration / 168)
  for (const reset of [first.reset - duration, first.reset]) {
    if (reset <= since) continue
    const start = reset - duration
    const end = Math.min(first.at, reset)
    if (start >= end) continue
    const bins = new Map<number, number>()
    let total = 0
    for (const event of events) {
      if (event.at < start || event.at > end || event.at >= reset) continue
      const bin = Math.floor((event.at - start) / step)
      const value = usage(event)
      bins.set(bin, (bins.get(bin) ?? 0) + value)
      total += value
    }
    if (!total) continue
    const used = reset === first.reset ? first.used : Math.min(1, total)
    let cumulative = 0
    for (let i = 0; start + i * step < end; i++) {
      const at = start + i * step
      if (at >= since) points.push({ at, reset, used: used * cumulative / total, estimated: true })
      cumulative += bins.get(i) ?? 0
    }
  }
  return points
}

export const profileOf = (account: string, window: LimitWindow, snapshots: QuotaReading[], activity: Activity[], now: number, updated?: number): Profile => {
  const scope = window.scope ?? window.label.split(' · ')[1] ?? null
  const matching = snapshots.filter(row => row.source === account && row.windowId === window.id && row.scope === scope && row.duration === (window.duration ?? null) && row.at <= now)
  const readings = matching.map(({ at, reset, used }) => ({ at, reset, used }))
  if (updated !== undefined && updated <= now && updated > (readings.at(-1)?.at ?? 0)) {
    readings.push({ at: updated, used: window.used, reset: window.resetsAt ?? null })
  }
  for (let i = 1; i < readings.length; i++) readings[i] = settledReading(readings[i - 1], readings[i]!)
  const profile: Profile = { account, id: window.id, readings: readings.filter(row => row.at >= now - (window.duration ?? 0)) }
  const last = readings.at(-1)
  if (!last || now - last.at > 2 * hour || !window.resetsAt || !sameReset(last.reset, window.resetsAt) || window.resetsAt <= now) return profile
  const events = activity.filter(event => matches(event.model, scope) && event.at <= now && (event.tokens || event.cost)).sort((a, b) => a.at - b.at)
  const tokens = events.some(event => !event.cost && event.tokens)
  const measure = (event: Activity) => tokens ? event.tokens : event.cost
  const duration = window.duration
  if (!duration) return profile
  const start = window.resetsAt - duration
  const measured = calibration(readings, events, measure, now)
  const elapsed = (last.at - start) / hour
  const usable = beyondRounding(last.used) || (last.used > 0 && elapsed >= 2)
  const spend = events.reduce((sum, event) => event.at >= start && event.at <= last.at ? sum + measure(event) : sum, 0)
  const anchor = spend && usable ? { ratio: last.used / spend, rounding: 0.01 / last.used } : undefined
  const fitted = blendRates(measured, anchor)
  const average = last.used / Math.max(1, elapsed)
  if (elapsed > 0 && usable) profile.pace = { at: now, baseline: Array(24).fill(average), recent: average, error: average }
  if (!fitted) return profile
  const first = profile.readings[0]
  if (first) {
    const estimates = backfill(first, now - duration, duration, events, event => measure(event) * fitted.ratio)
    profile.readings.unshift(...estimates)
  }
  const hours = new Map<number, number>()
  for (const event of events) {
    const at = startOfHour(event.at)
    hours.set(at, (hours.get(at) ?? 0) + measure(event) * fitted.ratio)
  }
  profile.pace = paceOf(hours, now, fitted.rounding) ?? profile.pace
  return profile
}
