import type { Limits, LimitWindow } from '@sand/accounts/contract'
import { type AccountUsage, day, type History, hour, hourKey, startOfHour } from '@sand/usage/contract'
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

const now = startOfHour(Date.now()) + 30 * 60_000
const home = 'home-pc'

const win = (id: string, label: string, used: number, duration: number, resetsIn: number): LimitWindow => ({
  id,
  label,
  used,
  duration,
  resetsAt: now + resetsIn,
})

const account = (kind: string, label: string, provider: string, windows: LimitWindow[]): AccountUsage => ({
  key: `${kind}|${home}`,
  source: kind,
  label,
  provider,
  billing: 'plan',
  kind,
  pc: home,
  pcName: 'Home',
  limits: { source: kind, windows, updated: now } as Limits,
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  turns: 0,
  cost: 0,
  billed: 0,
  unpriced: 0,
})

const steadyUse = (keys: string[]): History => {
  const since = startOfHour(now) - 3 * day
  const periods = Array.from({ length: 72 }, (_, index) => ({
    key: hourKey(since + index * hour),
    accounts: Object.fromEntries(keys.map(key => [key, { cost: 1, tokens: 0 }])),
  }))
  return { since, periods }
}

const makeGauges = () => {
  const accounts = [
    account('agy', 'Antigravity', 'antigravity', [
      win('w-gemini', 'Weekly · Gemini', 0.1, 7 * day, 5 * day),
      win('w-claude', 'Weekly · Claude and GPT models', 0.02, 7 * day, 5 * day),
      win('5h-gemini', '5-hour · Gemini', 0.1, 5 * hour, 2 * hour),
    ]),
    account('codex', 'Codex', 'openai', [
      win('weekly', 'Weekly', 0.3, 7 * day, 3 * day),
      win('5h', '5-hour', 0.4, 5 * hour, 3 * hour),
      win('daily', '1-day', 0.2, day, 12 * hour),
    ]),
  ]
  const plans = plansOf({
    accounts,
    live: [],
    sources: [],
    home,
  })
  return gaugesOf(plans, steadyUse(accounts.map(item => item.key)), now)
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
    expect(readingAt(codex, codex.forecast!.start)).toEqual({ left: 1 })
    expect(readingAt(codex, codex.forecast!.reset + hour)).toEqual({ afterReset: codex.forecast!.reset })
  })
})
