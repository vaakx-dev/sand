import { sameReset } from '@sand/accounts/contract'
import { day, hour, type Forecast, type Point } from '@sand/usage/contract'
import type { Gauge } from '../../data/gauges'
import type { Plan } from '../../data/pool'
import { allPlans } from '../../prefs'

export interface WindowOption {
  key: string
  duration: number
  label: string
}

export interface ForecastSeries {
  key: string
  gauge: Gauge
  label: string
  color: string
  rank: number
  forecast?: Forecast
}

export interface ForecastDomain {
  start: number
  end: number
  now: number
  sharedReset: boolean
}

const MINUTE = 60_000
const WEEK = 7 * day

const NAMED_WINDOWS: Record<number, string> = {
  [5 * hour]: '5-hour',
  [WEEK]: 'Weekly',
}

export const durationOf = ({ window }: Gauge) => Math.max(0, ...window.members.map(member => member.window.duration ?? 0))

export const timed = (gauge: Gauge) => durationOf(gauge) > 0

export const windowTypeLabel = (durationMs: number) => {
  const named = NAMED_WINDOWS[durationMs]
  if (named) return named
  if (durationMs % day === 0) return `${durationMs / day}-day`
  if (durationMs % hour === 0) return `${durationMs / hour}-hour`
  return `${Math.max(1, Math.round(durationMs / MINUTE))}-minute`
}

export const scopeOf = (windowLabel: string) => {
  const sep = windowLabel.indexOf(' · ')
  return sep === -1 ? undefined : windowLabel.slice(sep + 3)
}

export const seriesLabel = (gauge: Gauge, allProviders: boolean) => {
  const scope = scopeOf(gauge.window.label)
  if (allProviders) return scope ? `${gauge.plan.label} · ${scope}` : gauge.plan.label
  return scope ?? gauge.plan.label
}

export const forecastPlans = (gauges: Gauge[]): Plan[] => {
  const seen = new Map<string, Plan>()
  for (const gauge of gauges) {
    if (!timed(gauge)) continue
    if (!seen.has(gauge.plan.kind)) seen.set(gauge.plan.kind, gauge.plan)
  }
  return [...seen.values()]
}

export const resolvePlan = (plans: Plan[], chosen: string): Plan | undefined => {
  if (!chosen || chosen === allPlans) return undefined
  return plans.find(plan => plan.kind === chosen)
}

export const windowOptions = (gauges: Gauge[], plan?: Plan): WindowOption[] => {
  const durations = new Set<number>()
  for (const gauge of gauges) {
    if (plan && gauge.plan.kind !== plan.kind) continue
    const duration = durationOf(gauge)
    if (duration > 0) durations.add(duration)
  }
  return [...durations]
    .toSorted((first, second) => second - first)
    .map(duration => ({ key: String(duration), duration, label: windowTypeLabel(duration) }))
}

export const resolveWindow = (options: WindowOption[], chosen: string, gauges: Gauge[], plan?: Plan): WindowOption | undefined => {
  const exact = options.find(option => option.key === chosen)
  if (exact) return exact
  const withForecast = options.find(option =>
    gauges.some(gauge => (!plan || gauge.plan.kind === plan.kind) && durationOf(gauge) === option.duration && !!gauge.forecast),
  )
  return withForecast ?? options[0]
}

function historyPoints(points: Point[]): Point[] {
  const history: Point[] = []
  for (const point of points) {
    const previous = history.at(-1)
    const { refill } = point
    if (!previous || refill === undefined || refill < previous.at || refill - previous.at > 2 * hour || point.at - refill > 2 * hour) {
      history.push(point)
      continue
    }
    history.push({ at: refill, left: previous.left, estimated: previous.estimated }, { at: refill, left: point.left, estimated: point.estimated, refill })
    if (point.at > refill) history.push({ at: point.at, left: point.left, estimated: point.estimated })
  }
  return history
}

export const seriesOf = (
  gauges: Gauge[],
  plan: Plan | undefined,
  window: WindowOption | undefined,
  colorFor: (provider: string, providerIndex: number, rank: number) => string,
): ForecastSeries[] => {
  if (!window) return []
  const matching = gauges.filter(gauge => (!plan || gauge.plan.kind === plan.kind) && durationOf(gauge) === window.duration)
  const providers = [...new Set(matching.map(gauge => gauge.plan.provider))]
  const ranks = new Map<string, number>()
  const allProviders = !plan
  return matching.map(gauge => {
    const provider = gauge.plan.provider
    const rank = ranks.get(provider) ?? 0
    ranks.set(provider, rank + 1)
    return {
      key: gauge.key,
      gauge,
      label: seriesLabel(gauge, allProviders),
      color: colorFor(provider, providers.indexOf(provider), rank),
      rank,
      ...(gauge.forecast && { forecast: { ...gauge.forecast, past: historyPoints(gauge.forecast.past) } }),
    }
  })
}

export const domainOf = (series: ForecastSeries[]): ForecastDomain | undefined => {
  const forecasts = series.flatMap(item => (item.forecast ? [item.forecast] : []))
  if (!forecasts.length) return undefined
  const start = Math.min(...forecasts.map(forecast => forecast.start))
  const end = Math.max(...forecasts.map(forecast => forecast.reset))
  const now = forecasts[0]!.now
  const sharedReset = forecasts.every(forecast => sameReset(forecast.reset, end) && Math.abs(forecast.start - start) <= MINUTE)
  return { start, end, now, sharedReset }
}

export const pointIn = (forecast: Forecast, at: number): Point | undefined => {
  if (at < forecast.start || at > forecast.reset) return undefined
  const points = at > forecast.now ? forecast.ahead : forecast.past
  if (!points.length || at < points[0]!.at || at > points.at(-1)!.at) return undefined
  const index = points.findLastIndex(point => point.at <= at)
  const previous = points[index]!
  const next = points[index + 1]
  if (!next || previous.at === at) return previous
  if (next.breakBefore) return undefined
  return at - previous.at <= next.at - at ? previous : next
}

export const readingAt = (item: ForecastSeries, hovered: number | undefined): { left?: number; afterReset?: number; estimated?: boolean } => {
  const { forecast, gauge } = item
  if (!forecast || hovered === undefined) return { left: gauge.state.left }
  const point = pointIn(forecast, hovered)
  if (point) return { left: point.left, ...(point.estimated && { estimated: true }) }
  if (hovered > forecast.reset) return { afterReset: forecast.reset }
  return {}
}
