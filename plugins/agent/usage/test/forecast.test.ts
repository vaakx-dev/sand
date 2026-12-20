import type { LimitWindow, QuotaReading } from '@sand/accounts/contract'
import { day, type History, hour, poolForecast, startOfHour } from '@sand/usage/contract'
import { expect, test } from 'bun:test'
import { profileOf, type Activity } from '../src/forecast/calibrate'
import { demand, paceOf } from '../src/forecast/hours'

const now = startOfHour(new Date(2026, 0, 15, 12).getTime())
const week = 7 * day
const reset = now - hour
const window = { id: 'week', label: 'Weekly · Gemini', used: 0.01, duration: week, resetsAt: reset + week }
const reading = (at: number, used: number, boundary = reset): QuotaReading => ({ source: 'a', windowId: 'week', at, used, reset: boundary, duration: week, scope: 'Gemini' })
const observations = [
  reading(now - week - hour, 0.2),
  reading(now - week, 0.24),
  reading(now - 3 * hour, 0.41),
  reading(now - 2 * hour, 0.47),
  reading(reset, 0, reset + week),
  reading(now, 0.01, reset + week),
]
const activity: Activity[] = Array.from({ length: 72 }, (_, i) => ({ at: now - (i + 0.5) * hour, model: 'sample/gemini-pro', cost: 1, tokens: 100 }))
const project = (rows: QuotaReading[], events: Activity[]) => {
  const profiles = [profileOf('a', window, rows, events, now)]
  return poolForecast([{ account: 'a', window }], { since: now - 8 * day, profiles, periods: [] }, now)!
}

test('observations cover a full rolling week even without a projection, with gaps and a refill at reset', () => {
  const forecast = project(observations, [])
  expect(forecast.start).toBe(now - week)
  expect(forecast.past.map(point => point.left)).toEqual([0.76, 1 - 0.41, 0.53, 1, 0.99])
  expect(forecast.past[1]?.breakBefore).toBe(true)
  expect(forecast.past[3]).toMatchObject({ breakBefore: true, refill: reset })
  expect(forecast.outAt).toBeUndefined()
  expect(forecast.ahead).toEqual([])
})

test('a rounded post-reset 1% does not override prior calibration, and weak evidence has no run-out time', () => {
  const forecast = project(observations, activity)
  expect(forecast.ahead[1]?.left).toBeCloseTo(0.93)
  expect(forecast.outAt).toBeCloseTo(now + 16.5 * hour, -2)
  const weak = project(observations.slice(-2), activity)
  expect(weak.ahead).toEqual([])
  expect(weak.outAt).toBeUndefined()
})

test('measured usage blends with the reset rate at two points and replaces it at four', () => {
  const active = { ...window, used: 0.08, resetsAt: now + week - 8 * hour }
  const rate = (previous: number) => {
    const rows = [reading(now - hour, previous, active.resetsAt), reading(now, active.used, active.resetsAt)]
    return profileOf('a', active, rows, activity, now).pace?.recent
  }
  expect(rate(0.06)).toBeCloseTo(0.015, 8)
  expect(rate(0.04)).toBeCloseTo(0.04, 8)
})

test('reset timestamp jitter preserves calibration, the projected run and only the real refill', () => {
  const offsets = [0, 1, 0, 5_000, -2_000, 1]
  const jittered = observations.map((row, i) => ({ ...row, reset: row.reset! + offsets[i]! }))
  const forecast = project(jittered, activity)
  expect(forecast.outAt).toBeCloseTo(now + 16.5 * hour, -2)
  expect(forecast.ahead).toEqual(project(observations, activity).ahead)
  expect(forecast.past.filter(point => point.refill)).toHaveLength(1)
  expect(forecast.past.at(-1)?.breakBefore).toBe(false)
})

test('only matching activity between readings counts, and incomplete pricing switches the entire scope to tokens', () => {
  const mixed = activity.map((event, i) => ({ ...event, cost: i === 2 ? 0 : 10 }))
  const unrelated = { ...mixed[2]!, model: 'sample/claude', tokens: 500_000 }
  const mixedForecast = project(observations, [...mixed, unrelated])
  const reference = project(observations, activity)
  expect(mixedForecast.ahead).toHaveLength(reference.ahead.length)
  mixedForecast.ahead.forEach((point, i) => expect(point.left).toBeCloseTo(reference.ahead[i]!.left, 10))
  expect(project(observations, [unrelated]).ahead).toEqual([])
})

test('a correction near now stays recorded without inventing a reset or a vertical jump', () => {
  const rows = [reading(now - 60_000, 0.07, reset + week), reading(now, 0.06, reset + week)]
  const forecast = project(rows, activity)
  expect(forecast.past.slice(-2).map(point => point.left)).toEqual([1 - 0.07, 1 - 0.06])
  expect(forecast.past.at(-1)?.breakBefore).toBe(true)
  expect(forecast.past.at(-1)?.refill).toBeUndefined()
})

test('a cached current limit sets an elapsed pace without inventing ledger history, but an unused plan has none', () => {
  const active = { ...window, used: 0.06, resetsAt: now + week - 4 * hour }
  const profile = profileOf('a', active, [], [], now, now)
  expect(profile.readings).toEqual([{ at: now, reset: active.resetsAt, used: active.used }])
  expect(profile.pace?.recent).toBeCloseTo(0.015)
  expect(profileOf('a', { ...active, used: 0 }, [], activity, now, now).pace).toBeUndefined()
  expect(profileOf('a', active, [], activity, now, now - 3 * hour).pace).toBeUndefined()
})

test('recent weeks weigh more, a burst fades and an uneven history increases uncertainty', () => {
  const pattern = (recent: boolean, burst = false) => paceOf(new Map(Array.from({ length: 336 }, (_, i) => [now - (i + 1) * hour, burst && !i ? 80 : (i < 168) === recent ? 2 : 1])), now, 0.05)!
  const typical = pattern(true)
  const burst = pattern(true, true)
  expect(typical.baseline[0]!).toBeGreaterThan(pattern(false).baseline[0]!)
  expect(demand(burst, now, 0)).toBeGreaterThan(demand(burst, now + day, 0))
  expect(demand(burst, now + week, 0)).toBeLessThan(3)
  expect(burst.error).toBeGreaterThan(typical.error)
})

const pooled = (used: number, rate: number) => {
  const members = ['a', 'b'].map((account, i) => ({ account, window: { id: 'week', label: 'Week', used, duration: week, resetsAt: now + (2 + i * 2) * day } satisfies LimitWindow }))
  const history: History = { since: now - week, periods: [], profiles: members.map(({ account }) => ({ account, id: 'week', readings: [], pace: { baseline: Array(24).fill(rate), recent: rate, at: now, error: 0 } })) }
  return poolForecast(members, history, now)!
}

test('a pool drains the earliest reset first, only reporting exhaustion when every account is empty', () => {
  const short = pooled(0.9, 0.005)
  expect(short.outAt).toBeCloseTo(now + 20 * hour, -2)
  expect(short.backAt).toBe(now + 2 * day)
  const roomy = pooled(0.5, 0.002)
  expect(roomy.outAt).toBeUndefined()
  expect(roomy.leftAtReset).toBeCloseTo(0.308)
})
