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
    if (delta < 0.04 - 1e-9) return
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
  return weight ? { ratio: usage / weight, rounding: Math.sqrt(errors) / usage } : undefined
}

export const profileOf = (account: string, window: LimitWindow, snapshots: QuotaReading[], activity: Activity[], now: number): Profile => {
  const scope = window.scope ?? window.label.split(' · ')[1] ?? null
  const matching = snapshots.filter(row => row.source === account && row.windowId === window.id && row.scope === scope && row.duration === (window.duration ?? null) && row.at <= now)
  const readings = matching.map(({ at, reset, used }) => ({ at, reset, used }))
  const profile: Profile = { account, id: window.id, readings: readings.filter(row => row.at >= now - (window.duration ?? 0)) }
  const last = readings.at(-1)
  if (!last || now - last.at > 2 * hour || !window.resetsAt || !sameReset(last.reset, window.resetsAt) || window.resetsAt <= now) return profile
  const events = activity.filter(event => matches(event.model, scope) && event.at <= now && (event.tokens || event.cost)).sort((a, b) => a.at - b.at)
  const tokens = events.some(event => !event.cost && event.tokens)
  const measure = (event: Activity) => tokens ? event.tokens : event.cost
  const fitted = calibration(readings, events, measure, now)
  if (!fitted) return profile
  const hours = new Map<number, number>()
  for (const event of events) {
    const at = startOfHour(event.at)
    hours.set(at, (hours.get(at) ?? 0) + measure(event) * fitted.ratio)
  }
  profile.pace = paceOf(hours, now, fitted.rounding)
  return profile
}
