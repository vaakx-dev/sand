import type { LimitWindow } from '@sand/accounts/contract'
import { day, emptyTotals, type History, historyOf, hour, hourKey, poolForecast, startOfHour } from '@sand/usage/contract'
import { expect, test } from 'bun:test'

const now = new Date(2026, 0, 15, 12, 30).getTime()

const projection = (older: number, current?: number, partial = false) => {
  const period = (at: number, cost: number) => {
    const totals = emptyTotals()
    totals.usage.input = 100
    totals.cost = cost
    totals.unpriced = cost === 0 || (partial && at === now - hour) ? 1 : 0
    return { key: hourKey(at), accounts: { a: totals }, models: {} }
  }
  const periods = [period(now - 7 * day, older)]
  if (current !== undefined) periods.push(period(now - hour, current))
  const history = historyOf({ since: now - 8 * day, accounts: [], periods })
  const window = { id: 'five', label: '5-hour', used: 0.35, duration: 5 * hour, resetsAt: now + hour }
  return poolForecast([{ account: 'a', window }], history, now)
}

test('priced history and unpriced current usage produce a continuous token forecast', () => {
  const forecast = projection(2, 0)!
  expect(forecast.past[0]?.left).toBe(1)
  expect(forecast.past.at(-1)).toEqual({ at: now, left: 0.65 })
  expect(forecast.ahead[0]).toEqual(forecast.past.at(-1))
  expect(forecast.ahead.at(-1)?.left).toBeCloseTo(0.475)
})

test('only complete pricing weights the weekly pattern by cost', () => {
  expect(projection(2, 1)?.leftAtReset).toBeCloseTo(0.3)
  expect(projection(0, 0)?.leftAtReset).toBeCloseTo(0.475)
  expect(projection(0, 1)?.leftAtReset).toBeCloseTo(0.475)
  expect(projection(2, 1, true)?.leftAtReset).toBeCloseTo(0.475)
  expect(projection(2)).toBeUndefined()
})

const steadyUse = (account: string): History => {
  const since = startOfHour(now) - 3 * day
  const periods = Array.from({ length: 72 }, (_, index) => ({ key: hourKey(since + index * hour), accounts: { [account]: { cost: 1, tokens: 0 } } }))
  return { since, periods }
}

const week = (used: number, resetsIn: number): LimitWindow => ({ id: 'week', label: 'Week', used, duration: 7 * day, resetsAt: now + resetsIn })

test('a pool spends the budget that resets first, and what is left in each account when it resets counts as unused', () => {
  const forecast = poolForecast(
    [
      { account: 'a', window: week(0.5, 2 * day) },
      { account: 'b', window: week(0, 6 * day) },
    ],
    steadyUse('a'),
    now,
  )

  expect(forecast?.start).toBe(now - 5 * day)
  expect(forecast?.reset).toBe(now + 6 * day)
  expect(forecast?.ahead[0]?.left).toBeCloseTo(0.75)
  expect(forecast?.leftAtReset).toBeCloseTo(0.25)
  expect(forecast?.outAt).toBeUndefined()
})

test('a window that starts mid-hour counts only the usage after it starts', () => {
  const fiveHours = { id: 'five', label: '5-hour', used: 0.35, duration: 5 * hour, resetsAt: now + hour }
  const forecast = poolForecast([{ account: 'a', window: fiveHours }], steadyUse('a'), now)

  expect(forecast?.leftAtReset).toBeCloseTo(0.55, 3)
})

test('a pool runs out only once every account is spent, and is back when the first one resets', () => {
  const forecast = poolForecast(
    [
      { account: 'a', window: week(0.9, 2 * day) },
      { account: 'b', window: week(0.9, 4 * day) },
    ],
    steadyUse('a'),
    now,
  )

  expect(forecast?.outAt).toBeCloseTo(now + 16 * hour, -4)
  expect(forecast?.backAt).toBe(now + 2 * day)
})
