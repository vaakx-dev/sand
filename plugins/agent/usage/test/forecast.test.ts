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

test('one-point dips preserve the whole calibration interval and a continuous history', () => {
  const rows = [reading(now - 4 * hour, 0.4), reading(now - 3 * hour, 0.43), reading(now - 3 * hour + 1000, 0.42), reading(now - 2 * hour, 0.48)]
  const forecast = project([...rows, ...observations.slice(-2)], activity)
  const measured = forecast.past.filter(point => !point.estimated)
  expect(measured.slice(0, 4).map(point => point.left)).toEqual([0.6, 1 - 0.43, 1 - 0.43, 0.52])
  expect(measured.filter(point => point.breakBefore).map(point => point.at)).toEqual([reset])
  expect(forecast.ahead[1]?.left).toBeCloseTo(0.95, 8)
})

test('a live dip does not lift the start of the projection above the last observation', () => {
  const rows = [reading(reset, 0, reset + week), reading(now - 1000, 0.02, reset + week), reading(now, 0.01, reset + week)]
  const forecast = project(rows, activity)
  expect(forecast.past.at(-1)?.left).toBe(0.98)
  expect(forecast.ahead[0]?.left).toBe(0.98)
})

test('a gap over two hours starts a new segment even with a one-point drop', () => {
  const rows = [reading(now - 4 * hour - 1, 0.43), reading(now - 2 * hour, 0.42)]
  expect(project(rows, []).past.at(-1)).toMatchObject({ breakBefore: true, left: 1 - 0.42 })
})

test.each([
  ['unchanged deadline', 0.91, reset],
  ['rescheduled deadline', 1, reset + week],
] as const)('a full refill before the deadline steps at the observation: %s', (_, used, deadline) => {
  const at = now - 2 * hour
  const rows = [reading(at - 12 * 60_000, used), reading(at, 0, deadline), reading(at + 3 * 60_000, 0, deadline + 180_000)]
  const { past } = project(rows, [])
  expect(past.filter(point => point.refill)).toMatchObject([{ at, left: 1, refill: at }])
  expect(past.at(-1)?.breakBefore).toBe(false)
})

test('idle quota stays flat across long waits, while unobserved consumption stays unknown', () => {
  const rows = [reading(now - 14 * hour, 0.9), reading(now - 10 * hour, 0.9), reading(now - 6 * hour, 1), reading(now - 2 * hour, 1)]
  expect(project(rows, []).past.filter(point => point.breakBefore).map(point => point.at)).toEqual([now - 6 * hour])
})

test('a larger correction near now stays recorded without inventing a reset or a vertical jump', () => {
  const rows = [reading(now - 60_000, 0.08, reset + week), reading(now, 0.06, reset + week)]
  const forecast = project(rows, activity)
  expect(forecast.past.slice(-2).map(point => point.left)).toEqual([1 - 0.08, 1 - 0.06])
  expect(forecast.past.at(-1)?.breakBefore).toBe(false)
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

test('a week of heavy turns replaces the old utility-call pace across priced and unpriced models', () => {
  const events = Array.from({ length: 28 * 24 }, (_, i) => ({
    at: now - (i + 0.5) * hour,
    model: i % 2 ? 'sample/gemini-pro' : 'sample/gemini-lite',
    cost: i % 2 ? 1 : 0,
    tokens: i < 7 * 24 ? 50_000_000 : 25_000,
  }))
  const forecast = project(observations, events)
  expect(forecast.ahead[1]!.left).toBeLessThan(0.95)
  expect(forecast.outAt).toBeLessThan(now + 36 * hour)
})

test('recent sustained activity counts immediately but one extreme hour cannot set the pace', () => {
  const pace = (heavy: number) => paceOf(new Map(Array.from({ length: 28 * 24 }, (_, i) => [now - (i + 1) * hour, i < heavy ? 0.04 : 0.00002])), now, 0)!
  expect(pace(1).recent).toBeLessThan(0.0001)
  expect(pace(8).recent).toBeGreaterThan(0.03)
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
