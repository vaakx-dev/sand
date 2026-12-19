import { percent } from '@sand/util'
import type { Kit } from '@sand/ui-kit/contract'
import type { Forecast } from '@sand/usage/contract'
import { useSignal } from '@sand/reactive'
import { Row } from '@sand/ui'
import { useState } from 'react'
import type { Gauge } from '../../data/gauges'
import type { Props } from '../page'
import { allPlans } from '../../prefs'
import { whenText } from '../plans/pace'
import { usageSection, usageTile, Meta, RowName } from '../section'
import { Chooser } from '../chooser'
import { DASH, ForecastChart } from './chart'
import { domainOf, forecastPlans, type ForecastDomain, type ForecastSeries, readingAt, resolvePlan, resolveWindow, seriesOf, windowOptions } from './model'

const UNUSED_SHOWN = 0.005
const MIX_WEIGHTS = [100, 56, 36]

const timeText = (at: number) => new Date(at).toLocaleString('en', { weekday: 'short', hour: 'numeric', minute: '2-digit' })

const seriesColor = (kit: Kit, provider: string, providerIndex: number, rank: number) => {
  const base = kit.providerColor(provider, providerIndex)
  if (rank === 0) return base
  const target = base === kit.providerColor('openai') ? 'var(--sand-color-neutral-500)' : 'var(--sand-color-neutral-100)'
  return `color-mix(in srgb, ${base} ${MIX_WEIGHTS[rank] ?? 28}%, ${target})`
}

function verdict({ outAt, backAt, reset, leftAtReset, now }: Forecast) {
  if (outAt !== undefined)
    return (
      <span className="ui-metric font-medium text-neutral-200">{outAt <= now ? 'Used up until ' + whenText(backAt ?? reset) : 'Runs out ' + whenText(outAt)}</span>
    )
  return (
    <span className="ui-metric text-neutral-400">
      {leftAtReset < UNUSED_SHOWN ? 'Uses all by ' : '~' + percent(leftAtReset) + ' left by '}
      {whenText(reset)}
    </span>
  )
}
const missingStatus = ({ state, resetAt }: Gauge) => {
  if (state.left <= 0) return 'Used up until reset'
  return resetAt ? 'Not enough usage yet' : 'Starts with next message'
}

const value = (item: ForecastSeries, hovered: number | undefined) => {
  const { left, afterReset } = readingAt(item, hovered)
  if (left !== undefined) return <span className="ui-metric font-medium text-neutral-100">{percent(left)} left</span>
  const reset = afterReset === undefined ? undefined : whenText(afterReset)
  return (
    <span className="ui-metric font-medium text-neutral-500" title={reset}>
      {reset ? <>Resets<span className="max-sm:sr-only"> {reset}</span></> : '—'}
    </span>
  )
}

function Legend({ color, pace }: { color: string; pace: boolean }) {
  const entry = (label: string, stroke: string, dashed: boolean) => (
    <span className="inline-flex items-center gap-2">
      <svg viewBox="0 0 18 6" width={18} height={6} className="shrink-0" aria-hidden="true">
        <line x1={0} x2={18} y1={3} y2={3} stroke={stroke} strokeWidth={2} strokeDasharray={dashed ? DASH : undefined} />
      </svg>
      <Meta>{label}</Meta>
    </span>
  )
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 px-1">
      {entry('Left', color, false)}
      {entry('Forecast', color, true)}
      {pace && entry('Even pace', 'var(--sand-color-neutral-500)', true)}
    </div>
  )
}
const rowStyle = { gridColumn: '1 / -1', gridTemplateColumns: 'subgrid' }
const rowClass = 'grid items-baseline whitespace-nowrap px-1 py-1.5 text-right text-xs sm:px-2'
const name = (item: ForecastSeries) => (
  <span className="flex min-w-0 items-center gap-1 text-left sm:gap-2">
    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
    <RowName>{item.label}</RowName>
  </span>
)

const ForecastSkeleton = () =>
  usageTile(
    'gap-3 p-4',
    <div className="h-3.5 w-16 animate-pulse rounded-sm bg-neutral-800/70" />,
    <div className="h-48 w-full animate-pulse rounded-md bg-neutral-900" />,
    <div className="flex flex-col gap-2 border-t border-neutral-800/60 pt-2">
      <div className="h-4 w-2/3 animate-pulse rounded-sm bg-neutral-900" />
    </div>,
  )

function Card({ title, series, domain }: { title: string; series: ForecastSeries[]; domain: ForecastDomain }) {
  const [hovered, hover] = useState<number>()
  const [pinned, pin] = useState<string>()
  const [preview, peek] = useState<string>()
  const focused = pinned ?? preview
  const plotted = series.filter(item => item.forecast)
  const single = plotted.length === 1
  const row = (item: ForecastSeries) => {
    const { key, forecast, gauge } = item
    const content = (
      <>
        {name(item)}
        {value(item, hovered)}
        <span className="whitespace-normal sm:w-48">{forecast ? verdict(forecast) : <span className="text-neutral-500">{missingStatus(gauge)}</span>}</span>
      </>
    )
    if (single || !forecast)
      return (
        <div key={key} className={rowClass} style={rowStyle}>
          {content}
        </div>
      )
    return (
      <button
        key={key}
        type="button"
        aria-pressed={pinned === key}
        style={rowStyle}
        className={[
          rowClass,
          'cursor-pointer rounded-md transition-all',
          pinned === key ? 'bg-neutral-900' : 'hover:bg-neutral-900/70',
          focused && focused !== key ? 'opacity-45' : '',
        ].join(' ')}
        onClick={() => pin(pinned === key ? undefined : key)}
        onPointerEnter={event => {
          if (event.pointerType === 'mouse') peek(key)
        }}
        onPointerLeave={event => {
          if (event.pointerType === 'mouse' && preview === key) peek(undefined)
        }}
      >
        {content}
      </button>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      {usageTile(
        'gap-3 p-4',
        <Row justify="space-between">
          <div className="ui-metric flex min-w-0" aria-live="polite">
            <Meta>{hovered === undefined ? 'Now' : timeText(hovered) + (hovered > domain.now ? ' · forecast' : '')}</Meta>
          </div>
          {hovered !== undefined && (
            <button
              type="button"
              className="ui-metric cursor-pointer text-xs text-neutral-400 transition-colors hover:text-neutral-100"
              onClick={() => hover(undefined)}
            >
              Now
            </button>
          )}
        </Row>,
        <ForecastChart {...{ title, series, domain, hovered, hover, focused }} />,
        <div className="-mx-3 grid gap-x-1.5 gap-y-1 border-t border-neutral-800/60 pt-2 sm:mx-0 sm:gap-x-3" style={{ gridTemplateColumns: 'minmax(3.75rem, 1fr) max-content auto' }}>
          {series.map(row)}
        </div>,
      )}
      <Legend color={single ? plotted[0]!.color : 'var(--sand-color-neutral-300)'} pace={single || domain.sharedReset || !!focused} />
    </div>
  )
}
export function ForecastSection({ kit, model }: Props) {
  const gauges = useSignal(model.gauges)
  const hasHistory = useSignal(model.hasHistory)
  const historyBusy = useSignal(model.historyBusy)
  const plans = forecastPlans(gauges)
  const plan = resolvePlan(plans, useSignal(model.forecast))
  const windows = windowOptions(gauges, plan)
  const win = resolveWindow(windows, useSignal(model.forecastWindow), gauges, plan)
  if (!plans.length) return null
  if (!hasHistory && historyBusy) return usageSection('Forecast', null, <ForecastSkeleton />)
  const series = seriesOf(gauges, plan, win, (provider, index, rank) => seriesColor(kit, provider, index, rank))
  const title = [plan?.label ?? 'All', win?.label].filter(Boolean).join(' ')
  const domain = domainOf(series)
  const all = { key: allPlans, label: 'All' }
  const providers = plans.map(item => ({ key: item.kind, label: item.label }))
  const actions = (
    <Row wrap>
      {plans.length > 1 && (
        <Chooser
          kit={kit}
          options={[all, ...providers]}
          selected={providers.find(item => item.key === plan?.kind) ?? all}
          title="Provider to forecast"
          choice={model.forecast}
        />
      )}
      {win && <Chooser kit={kit} options={windows} selected={win} title="Window duration" choice={model.forecastWindow} />}
    </Row>
  )
  return usageSection(
    'Forecast',
    actions,
    domain ? (
      <Card key={title} {...{ title, series, domain }} />
    ) : series.length ? (
      usageTile(
        'gap-2 p-4',
        series.map(item => (
          <div key={item.key} className="flex items-baseline justify-between gap-2 sm:gap-4">
            {name(item)}
            <p className="min-w-0 text-right text-sm text-neutral-400">{missingStatus(item.gauge)}</p>
          </div>
        )),
      )
    ) : null,
  )
}
