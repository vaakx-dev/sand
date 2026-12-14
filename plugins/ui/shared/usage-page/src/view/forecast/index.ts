import { percent } from '@sand/util'
import type { Kit } from '@sand/ui-kit/contract'
import { button, colorVar, derive, div, dynamicChild, line, show, sig, span, svg, type Derive, type Sig } from '@vaakx-dev/vrui'
import type { Forecast } from '@sand/usage/contract'
import type { Gauge } from '../../data/gauges'
import type { Plan } from '../../data/pool'
import { allPlans } from '../../prefs'
import { whenText } from '../plans/pace'
import { usageSection, usageTile } from '../section'
import { DASH, forecastChart } from './chart'
import {
  domainOf,
  forecastPlans,
  type ForecastDomain,
  type ForecastSeries,
  pointIn,
  resolvePlan,
  resolveWindow,
  seriesOf,
  type WindowOption,
  windowOptions,
} from './model'

export interface ForecastProps {
  kit: Kit
  gauges: Derive<Gauge[]>
  chosen: Sig<string>
  window: Sig<string>
}

const UNUSED_SHOWN = 0.005
const MIX_WEIGHTS = [100, 56, 36]

const timeText = (at: number) => new Date(at).toLocaleString('en', { weekday: 'short', hour: 'numeric', minute: '2-digit' })

const seriesColor = (kit: Kit, provider: string, providerIndex: number, rank: number) => {
  const base = kit.providerColor(provider, providerIndex)
  if (rank === 0) return base
  const target = base === colorVar('neutral', 100) ? colorVar('neutral', 500) : colorVar('neutral', 100)
  return `color-mix(in srgb, ${base} ${MIX_WEIGHTS[rank] ?? 28}%, ${target})`
}

const compactVerdict = ({ outAt, backAt, reset, leftAtReset, now }: Forecast) => {
  if (outAt !== undefined && outAt <= now)
    return span({ class: 'ui-metric font-medium text-neutral-200' }, `Used up until ${whenText(backAt ?? reset)}`)
  if (outAt !== undefined)
    return span({ class: 'ui-metric font-medium text-neutral-200' }, `Runs out ${whenText(outAt)}`)
  if (leftAtReset < UNUSED_SHOWN) return span({ class: 'ui-metric text-neutral-400' }, `Uses all by ${whenText(reset)}`)
  return span({ class: 'ui-metric text-neutral-400' }, `~${percent(leftAtReset)} left by ${whenText(reset)}`)
}

const missingStatus = ({ state, resetAt }: Gauge) => {
  if (state.left <= 0) return 'Used up until reset'
  return resetAt ? 'Not enough usage yet' : 'Starts with next message'
}

const legendLine = (color: string, dashed: boolean) =>
  svg(
    { viewBox: '0 0 18 6', width: 18, height: 6, class: 'shrink-0', 'aria-hidden': 'true' },
    line({ x1: 0, x2: 18, y1: 3, y2: 3, stroke: color, strokeWidth: 2, ...(dashed && { strokeDasharray: DASH }) }),
  )

const keyLegend = ({ metaLine }: Kit, color: string, showPace: () => boolean) =>
  div(
    { class: 'flex flex-wrap gap-x-4 gap-y-1 px-1' },
    span({ class: 'inline-flex items-center gap-2' }, legendLine(color, false), metaLine('Left')),
    span({ class: 'inline-flex items-center gap-2' }, legendLine(color, true), metaLine('Forecast')),
    show(showPace, () => span({ class: 'inline-flex items-center gap-2' }, legendLine(colorVar('neutral', 500), true), metaLine('Even pace'))),
  )

const providerChooser = (
  { choiceItem, dropdown, icon, secondaryAction }: Kit,
  plans: Derive<Plan[]>,
  selected: Derive<Plan | undefined>,
  chosen: Sig<string>,
) =>
  show(
    () => plans.get().length > 1,
    () =>
      dropdown({
        placement: 'below-left',
        trigger: press =>
          secondaryAction(
            { ...press, title: 'Provider to forecast', class: 'max-w-48' },
            span({ class: 'truncate' }, () => selected.get()?.label ?? 'All'),
            icon('down', 'sm'),
          ),
        items: close => [
          choiceItem(
            {
              selected: () => !selected.get(),
              onClick: () => {
                chosen.set(allPlans)
                close()
              },
            },
            span({ class: 'min-w-0 flex-1 truncate' }, 'All'),
          ),
          ...plans.get().map(plan =>
            choiceItem(
              {
                selected: () => selected.get()?.kind === plan.kind,
                onClick: () => {
                  chosen.set(plan.kind)
                  close()
                },
              },
              span({ class: 'min-w-0 flex-1 truncate' }, plan.label),
            ),
          ),
        ],
      }),
  )

const windowChooser = (
  { choiceItem, dropdown, icon, secondaryAction }: Kit,
  options: Derive<WindowOption[]>,
  selected: Derive<WindowOption | undefined>,
  chosen: Sig<string>,
) =>
  show(
    () => options.get().length > 1,
    () =>
      dropdown({
        placement: 'below-left',
        trigger: press =>
          secondaryAction(
            { ...press, title: 'Window duration', class: 'max-w-48' },
            span({ class: 'truncate' }, () => selected.get()?.label ?? ''),
            icon('down', 'sm'),
          ),
        items: close =>
          options.get().map(option =>
            choiceItem(
              {
                selected: () => selected.get()?.key === option.key,
                onClick: () => {
                  chosen.set(option.key)
                  close()
                },
              },
              span({ class: 'min-w-0 flex-1 truncate' }, option.label),
            ),
          ),
      }),
  )

const timeHeader = ({ metaLine }: Kit, domain: ForecastDomain, hovered: Sig<number | undefined>) =>
  div(
    { class: 'flex items-center justify-between gap-2' },
    div(
      { class: 'ui-metric flex min-w-0', 'aria-live': 'polite' },
      metaLine(() => {
        const at = hovered.get()
        if (at === undefined) return 'Now'
        return at > domain.now ? `${timeText(at)} · forecast` : timeText(at)
      }),
    ),
    show(
      () => hovered.get() !== undefined,
      () =>
        button(
          {
            type: 'button',
            class: 'ui-metric cursor-pointer text-xs text-neutral-400 transition-colors hover:text-neutral-100',
            onClick: () => hovered.set(undefined),
          },
          'Now',
        ),
    ),
  )

const valueText = (item: ForecastSeries, hovered: number | undefined): { text: string; muted: boolean } => {
  const { forecast, gauge } = item
  if (!forecast) return { text: `${percent(gauge.state.left)} left`, muted: false }
  if (hovered === undefined) return { text: `${percent(pointIn(forecast, forecast.now)?.left ?? gauge.state.left)} left`, muted: false }
  const point = pointIn(forecast, hovered)
  if (point) return { text: `${percent(point.left)} left`, muted: false }
  if (hovered > forecast.reset) return { text: `Resets ${whenText(forecast.reset)}`, muted: true }
  return { text: '—', muted: true }
}

const seriesRow = (
  kit: Kit,
  item: ForecastSeries,
  interactive: boolean,
  hovered: Sig<number | undefined>,
  pinned: Sig<string | undefined>,
  preview: Sig<string | undefined>,
  focused: Derive<string | undefined>,
) => {
  const { key, color, label, forecast, gauge } = item
  const isPinned = () => pinned.get() === key
  const isDimmed = () => interactive && !!focused.get() && focused.get() !== key
  const reading = () => valueText(item, hovered.get())

  const content = [
    span(
      { class: 'flex min-w-0 items-center gap-2' },
      span({ class: 'h-2 w-2 shrink-0 rounded-full', style: { backgroundColor: color } }),
      kit.rowName(label),
    ),
    span(
      { class: 'flex shrink-0 flex-wrap items-baseline gap-x-3 gap-y-1 pl-4 text-xs sm:justify-end sm:pl-0' },
      span({ class: ['ui-metric font-medium sm:text-right', () => (reading().muted ? 'text-neutral-500' : 'text-neutral-100')] }, () => reading().text),
      span({ class: 'sm:w-48 sm:text-right' }, forecast ? compactVerdict(forecast) : span({ class: 'text-neutral-500' }, missingStatus(gauge))),
    ),
  ]

  if (!interactive) return div({ class: 'flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-2 py-1.5' }, ...content)

  return button(
    {
      type: 'button',
      'aria-pressed': () => (isPinned() ? 'true' : 'false'),
      class: [
        'flex w-full cursor-pointer flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-md px-2 py-1.5 text-left transition-all',
        () => (isPinned() ? 'bg-neutral-900' : 'hover:bg-neutral-900/70'),
        () => (isDimmed() ? 'opacity-45' : ''),
      ],
      onClick: () => pinned.set(isPinned() ? undefined : key),
      onPointerEnter: (event: PointerEvent) => {
        if (event.pointerType === 'mouse') preview.set(key)
      },
      onPointerLeave: (event: PointerEvent) => {
        if (event.pointerType === 'mouse' && preview.get() === key) preview.set(undefined)
      },
    },
    ...content,
  )
}

const forecastCard = (kit: Kit, title: string, series: ForecastSeries[]) => {
  const domain = domainOf(series)
  const hovered = sig<number | undefined>(undefined)
  const pinned = sig<string | undefined>(undefined)
  const preview = sig<string | undefined>(undefined)
  const focused = derive(() => pinned.get() ?? preview.get())
  const plottedCount = series.filter(item => !!item.forecast).length
  const interactive = plottedCount > 1

  if (!domain) {
    return usageTile(
      'gap-2 p-4',
      ...series.map(item =>
        div(
          { class: 'flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1' },
          span(
            { class: 'flex min-w-0 items-center gap-2' },
            span({ class: 'h-2 w-2 shrink-0 rounded-full', style: { backgroundColor: item.color } }),
            kit.rowName(item.label),
          ),
          kit.secondaryText(missingStatus(item.gauge)),
        ),
      ),
    )
  }

  const keyColor = plottedCount === 1 ? series.find(item => !!item.forecast)!.color : colorVar('neutral', 300)
  const showPace = () => plottedCount === 1 || domain.sharedReset || !!focused.get()

  return div(
    { class: 'flex flex-col gap-3' },
    usageTile(
      'gap-3 p-4',
      timeHeader(kit, domain, hovered),
      forecastChart(kit, title, series, domain, hovered, focused),
      div(
        { class: 'flex flex-col gap-1 border-t border-neutral-800/60 pt-2' },
        ...series.map(item => seriesRow(kit, item, interactive && !!item.forecast, hovered, pinned, preview, focused)),
      ),
    ),
    keyLegend(kit, keyColor, showPace),
  )
}

export const forecastSection = ({ kit, gauges, chosen, window }: ForecastProps) => {
  const plans = derive(() => forecastPlans(gauges.get()))
  const selectedPlan = derive(() => resolvePlan(plans.get(), chosen.get()))
  const windows = derive(() => windowOptions(gauges.get(), selectedPlan.get()))
  const selectedWindow = derive(() => resolveWindow(windows.get(), window.get(), gauges.get(), selectedPlan.get()))
  const active = derive(() => {
    const plan = selectedPlan.get()
    const win = selectedWindow.get()
    const series = seriesOf(gauges.get(), plan, win, (provider, index, rank) => seriesColor(kit, provider, index, rank))
    const title = [plan?.label ?? 'All', win?.label].filter(Boolean).join(' ')
    return { title, series }
  })

  return show(
    () => plans.get().length > 0,
    () =>
      usageSection(
        'Forecast',
        div(
          { class: 'flex flex-wrap items-center gap-2' },
          providerChooser(kit, plans, selectedPlan, chosen),
          windowChooser(kit, windows, selectedWindow, window),
        ),
        dynamicChild(active, ({ title, series }) => (series.length ? forecastCard(kit, title, series) : null)),
      ),
  )
}
