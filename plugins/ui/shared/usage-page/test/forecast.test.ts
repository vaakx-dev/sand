import { day, hour, type Point } from '@sand/usage/contract'
import { describe, expect, test } from 'bun:test'
import { gaugesOf } from '../src/data/gauges'
import { plansOf } from '../src/data/pool'
import { allPlans } from '../src/prefs'
import {
  domainOf,
  forecastPlans,
  pointIn,
  readingAt,
  resolvePlan,
  resolveWindow,
  seriesOf,
  windowOptions,
  windowTypeLabel,
} from '../src/view/forecast/model'
import { accounts, history, home, now } from './forecast-fixture'

const makeGauges = () => gaugesOf(plansOf({ accounts, live: [], sources: [], home }), history, now)

function forecastWithHistory(past: Point[]) {
  const gauge = makeGauges()[0]!
  const gauges = [{ ...gauge, forecast: { ...gauge.forecast!, start: 0, past } }]
  return seriesOf(gauges, undefined, windowOptions(gauges)[0], provider => provider)[0]!.forecast!
}

describe('forecast model', () => {
  test('defaults to All providers and lists all window durations longest-first', () => {
    const gauges = makeGauges()
    const plans = forecastPlans(gauges)
    expect(plans.map(plan => plan.label)).toEqual(['Antigravity', 'Codex'])
    expect(resolvePlan(plans, allPlans)).toBeUndefined()
    expect(resolvePlan(plans, 'unknown')).toBeUndefined()
    expect(resolvePlan(plans, 'codex')?.label).toBe('Codex')

    const allWindows = windowOptions(gauges)
    expect(allWindows.map(option => option.label)).toEqual(['Weekly', '1-day', '5-hour'])

    const agyWindows = windowOptions(gauges, plans[0])
    expect(agyWindows.map(option => option.label)).toEqual(['Weekly', '5-hour'])
    expect(resolveWindow(agyWindows, String(day), gauges, plans[0])?.label).toBe('Weekly')
  })

  test('combines all providers for a window type with per-provider bucket ranks and distinct labels', () => {
    const gauges = makeGauges()
    const weekly = windowOptions(gauges)[0]!
    const colorCalls: [string, number, number][] = []
    const allSeries = seriesOf(gauges, undefined, weekly, (provider, index, rank) => {
      colorCalls.push([provider, index, rank])
      return `${provider}:${rank}`
    })

    expect(allSeries.map(item => [item.label, item.color, item.rank])).toEqual([
      ['Antigravity · Gemini', 'antigravity:0', 0],
      ['Antigravity · Claude and GPT models', 'antigravity:1', 1],
      ['Codex', 'openai:0', 0],
    ])
    expect(colorCalls).toEqual([
      ['antigravity', 0, 0],
      ['antigravity', 0, 1],
      ['openai', 1, 0],
    ])

    const agyPlan = forecastPlans(gauges)[0]!
    const agyOnly = seriesOf(gauges, agyPlan, weekly, (provider, _, rank) => `${provider}:${rank}`)
    expect(agyOnly.map(item => item.label)).toEqual(['Gemini', 'Claude and GPT models'])
  })

  test('computes shared time domain across differing reset times and bounds hover lookups', () => {
    const gauges = makeGauges()
    const weekly = windowOptions(gauges)[0]!
    const allSeries = seriesOf(gauges, undefined, weekly, provider => provider)
    const domain = domainOf(allSeries)!

    expect(domain.sharedReset).toBe(false)
    const codexForecast = allSeries.find(item => item.label === 'Codex')!.forecast!
    const agyForecast = allSeries.find(item => item.label === 'Antigravity · Gemini')!.forecast!

    expect(domain.start).toBe(Math.min(codexForecast.start, agyForecast.start))
    expect(domain.end).toBe(Math.max(codexForecast.reset, agyForecast.reset))

    const afterCodexReset = codexForecast.reset + 6 * hour
    expect(pointIn(codexForecast, afterCodexReset)).toBeUndefined()
    expect(pointIn(agyForecast, afterCodexReset)).toBeDefined()

    const agyPlan = forecastPlans(gauges)[0]!
    const agyOnly = seriesOf(gauges, agyPlan, weekly, provider => provider)
    expect(domainOf(agyOnly)!.sharedReset).toBe(true)
  })

  test('steps at each refill timestamp without bridging unrelated gaps', () => {
    const forecast = forecastWithHistory([
      { at: 0, left: 0.42 },
      { at: 12, left: 1, breakBefore: true, refill: 10 },
      { at: 20, left: 0.1 },
      { at: 30, left: 1, breakBefore: true, refill: 30 },
      { at: 40, left: 0, breakBefore: true },
      { at: 50, left: 1, breakBefore: true, refill: 50 },
    ])
    expect(forecast.past.map(({ at, left }) => [at, left])).toEqual([
      [0, 0.42],
      [10, 0.42],
      [10, 1],
      [12, 1],
      [20, 0.1],
      [30, 0.1],
      [30, 1],
      [40, 0],
      [50, 0],
      [50, 1],
    ])
    expect(forecast.past.filter(point => point.breakBefore).map(point => point.at)).toEqual([40])
    expect(forecast.past.filter(point => point.refill !== undefined).map(point => point.at)).toEqual([10, 30, 50])
    expect(pointIn(forecast, 9)?.left).toBe(0.42)
    expect(pointIn(forecast, 10)?.left).toBe(1)
    expect(pointIn(forecast, 35)).toBeUndefined()
    expect(pointIn(forecast, 49)?.left).toBe(0)
    expect(pointIn(forecast, 50)?.left).toBe(1)
  })

  test.each([0, 0.1])('carries %p remaining through long waits on both sides of a reset', left => {
    const forecast = forecastWithHistory([
      { at: hour, left },
      { at: 14 * hour, left: 1, breakBefore: true, refill: 8 * hour },
      { at: 15 * hour, left: 0.9 },
    ])
    expect(forecast.past.map(point => [point.at / hour, point.left])).toEqual([[1, left], [8, left], [8, 1], [14, 1], [15, 0.9]])
    expect(pointIn(forecast, 8 * hour - 1)?.left).toBe(left)
    expect(pointIn(forecast, 8 * hour)?.left).toBe(1)
    expect(pointIn(forecast, 12 * hour)?.left).toBe(1)
  })

  test('keeps the gap and sample order when the reset predates the last reading', () => {
    const refill = hour - 1
    const at = 2 * hour
    const past = [
      { at: hour, left: 0.42 },
      { at, left: 1, breakBefore: true, refill },
    ]
    const forecast = forecastWithHistory(past)
    expect(forecast.past).toEqual(past)
    expect(pointIn(forecast, (hour + at) / 2)).toBeUndefined()
  })

  test.each([5 * hour, day, 7 * day])('every series steps at early refills and connects ordinary usage (%i ms)', duration => {
    const at = now - hour
    const reset = now + hour
    const profiles = history.profiles!.map(({ account, id }) => ({
      account,
      id,
      readings: [
        { at: now - 5 * hour, used: 1, reset },
        { at, used: 0, reset },
        { at: now, used: 0.25, reset },
      ],
    }))
    const gauges = gaugesOf(plansOf({ accounts, live: [], sources: [], home }), { ...history, profiles }, now)
    const option = windowOptions(gauges).find(window => window.duration === duration)
    const series = seriesOf(gauges, undefined, option, provider => provider)
    expect(series.length).toBeGreaterThan(0)
    for (const { forecast } of series) {
      expect(forecast!.past.map(point => [point.at, point.left])).toEqual([[now - 5 * hour, 0], [at, 0], [at, 1], [now, 0.75]])
      expect(forecast!.past.some(point => point.breakBefore)).toBe(false)
    }
  })

  test('formats arbitrary window durations cleanly', () => {
    expect(windowTypeLabel(7 * day)).toBe('Weekly')
    expect(windowTypeLabel(5 * hour)).toBe('5-hour')
    expect(windowTypeLabel(24 * hour)).toBe('1-day')
    expect(windowTypeLabel(2 * hour)).toBe('2-hour')
    expect(windowTypeLabel(30 * 60_000)).toBe('30-minute')
  })

  test('legend reading matches Now remaining percent by default and only reflects scrubbed points when hovered', () => {
    const gauges = makeGauges()
    const weekly = windowOptions(gauges)[0]!
    const codex = seriesOf(gauges, undefined, weekly, provider => provider).find(item => item.label === 'Codex')!

    expect(readingAt(codex, undefined)).toEqual({ left: codex.gauge.state.left })
    expect(Math.round((readingAt(codex, undefined).left ?? 0) * 100)).toBe(70)
    expect(readingAt(codex, codex.forecast!.start)).toEqual({ left: 0.6 })
    const reset = codex.forecast!.reset - 7 * day
    expect(readingAt(codex, reset - hour / 2).left).toBeCloseTo(0.43, 2)
    expect(codex.forecast!.past.filter(point => point.at === reset).map(point => point.left)).toEqual([expect.closeTo(0.43, 2), 1])
    expect(readingAt(codex, reset)).toEqual({ left: 1 })
    expect(readingAt(codex, codex.forecast!.reset + hour)).toEqual({ afterReset: codex.forecast!.reset })
  })
})
