import { day, hour } from '@sand/usage/contract'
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
    expect(readingAt(codex, reset - hour / 2)).toEqual({})
    expect(readingAt(codex, reset)).toEqual({ left: 1 })
    expect(readingAt(codex, codex.forecast!.reset + hour)).toEqual({ afterReset: codex.forecast!.reset })
  })
})
