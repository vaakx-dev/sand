import { type LimitWindow, sameReset } from '@sand/accounts/contract'
import { settledReading, type Profile, type Observation } from './calibrate'
import { demand, hour, startOfHour, type Pattern } from './hours'

export interface Point {
  breakBefore?: boolean
  refill?: number
  estimated?: boolean
  at: number
  left: number
}

export interface Forecast {
  start: number
  now: number
  reset: number
  past: Point[]
  ahead: Point[]
  low: Point[]
  high: Point[]
  pace: Point[]
  outAt?: number
  backAt?: number
  leftAtReset: number
}

export interface Budget {
  start: number
  reset: number
  duration: number
  used: number
}

export interface Drawn extends Budget {
  profile?: Profile
}

interface Run {
  ahead: Point[]
  outAt?: number
  left: number
}

const clamp = (value: number) => Math.max(0, Math.min(1, value))

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length)

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

export const usedNow = ({ resetsAt, used }: LimitWindow, now: number) => (resetsAt !== undefined && resetsAt <= now ? 0 : clamp(used))

export const budgetOf = (window: LimitWindow, now: number): Budget | undefined => {
  const { duration, resetsAt } = window
  if (!duration) return undefined
  const reset = resetsAt !== undefined && resetsAt > now ? resetsAt : now + duration
  return { start: reset - duration, reset, duration, used: usedNow(window, now) }
}

export const paceAt = (budgets: Budget[], at: number) => mean(budgets.map(budget => clamp((budget.reset - at) / budget.duration)))

const paceOf = (budgets: Budget[], start: number, end: number): Point[] =>
  [...new Set([start, end, ...budgets.flatMap(budget => [budget.start, budget.reset])])]
    .filter(at => at >= start && at <= end)
    .sort((first, second) => first - second)
    .map(at => ({ at, left: paceAt(budgets, at) }))

const pastOf = (drawn: Drawn[], start: number, now: number) => {
  const events = drawn.flatMap(({ profile }, index) => (profile?.readings ?? []).map(reading => ({ index, reading })))
  const latest = new Map<number, Observation>()
  const points: Point[] = []
  let refill: number | undefined
  let gap = false
  for (const { index, reading: raw } of events.sort((a, b) => a.reading.at - b.reading.at)) {
    const { at } = raw
    if (at < start || at > now) continue
    const previous = latest.get(index)
    const reading = settledReading(previous, raw)
    if (previous && previous.used !== reading.used) {
      const { reset } = previous
      const changed = !sameReset(reset, reading.reset)
      if (changed && reset !== null && (reset <= at || sameReset(reset, at))) refill = Math.min(reset, at)
      else if (reading.used === 0) refill = at
      if (changed || refill !== undefined || at - previous.at > 2 * hour) gap = true
    }
    latest.set(index, reading)
    const rows = [...latest.values()]
    if (latest.size < drawn.length || rows.some(row => at - row.at > 2 * hour || (row.reset && row.reset <= at))) continue
    const point = { at, left: mean(rows.map(row => 1 - row.used)), breakBefore: gap, refill, estimated: rows.some(row => row.estimated) }
    points.push(point)
    refill = undefined
    gap = false
  }
  return { past: points, latest }
}

const drain = (budgets: Budget[], perHour: Pattern, now: number, end: number): Run => {
  const left = budgets.map(budget => 1 - budget.used)
  const soonestFirst = budgets.map((_, index) => index).sort((first, second) => budgets[first]!.reset - budgets[second]!.reset)
  const resets = budgets.map(budget => budget.reset)
  const firstReset = Math.min(...resets)
  const ahead: Point[] = [{ at: now, left: mean(left) }]
  let outAt: number | undefined
  for (let at = now; at < end; ) {
    const next = Math.min(startOfHour(at) + hour, ...resets.filter(reset => reset > at))
    const wanted = (perHour(at) * (next - at)) / hour
    let owed = wanted
    for (const index of soonestFirst) {
      if (budgets[index]!.reset <= at) continue
      const taken = Math.min(left[index]!, owed)
      left[index]! -= taken
      owed -= taken
    }
    if (outAt === undefined && owed > 0 && at < firstReset) outAt = at + (next - at) * (1 - owed / wanted)
    ahead.push({ at: next, left: mean(left) })
    at = next
  }
  return { ahead, outAt, left: mean(left) }
}

export const projectPool = (drawn: Drawn[], now: number): Forecast | undefined => {
  const start = now - Math.max(...drawn.map(budget => budget.duration))
  const end = Math.max(...drawn.map(budget => budget.reset))
  const { past, latest } = pastOf(drawn, start, now)
  const budgets = drawn.map((budget, index) => {
    const { used } = settledReading(latest.get(index), { at: now, reset: budget.reset, used: budget.used })
    return { ...budget, used }
  })
  const paces = drawn.flatMap(({ profile, reset }) => {
    const last = profile?.readings.at(-1)
    if (last && !sameReset(last.reset, reset)) return []
    return profile?.pace && now - profile.pace.at <= 2 * hour ? [profile.pace] : []
  })
  const base = { start, now, reset: end, past, pace: paceOf(drawn, Math.min(...drawn.map(budget => budget.start)), end) }
  if (paces.length !== drawn.length) {
    if (!past.length) return undefined
    return { ...base, ahead: [], low: [], high: [], leftAtReset: mean(budgets.map(budget => 1 - budget.used)) }
  }
  const run = (direction: number) => drain(budgets, at => sum(paces.map(pace => demand(pace, at, direction))), now, end)
  const even = run(0)
  const firstReset = Math.min(...drawn.map(budget => budget.reset))
  return {
    ...base,
    ahead: even.ahead,
    low: run(1).ahead,
    high: run(-1).ahead,
    ...(even.outAt !== undefined && { outAt: even.outAt, backAt: firstReset }),
    leftAtReset: even.left,
  }
}
