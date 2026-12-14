import { percent } from '@sand/util'
import type { Kit } from '@sand/ui-kit/contract'
import { colorVar, div, line, path, rect, show, span, type Derive, type Sig } from '@vaakx-dev/vrui'
import type { Point } from '@sand/usage/contract'
import { chartFrame, gridLine, guideLine } from '../chart/frame'
import { cssPercent } from '../chart/scale'
import { type ForecastDomain, type ForecastSeries, pointIn } from './model'
import { ticksOf } from './ticks'

export const DASH = '5 4'

const width = 1000
const height = 170
const top = 6
const levels = [1, 0.5, 0]
const nowFlip = 0.85
const lastTick = 0.82
const edgeMargin = 0.04

const toY = (left: number) => height - left * (height - top)

const tag = ({ metaLine }: Kit, text: string, at: string, look: string) => span({ class: ['pointer-events-none absolute top-0', look], style: { left: at } }, metaLine(text))

export const forecastChart = (
  kit: Kit,
  label: string,
  series: ForecastSeries[],
  domain: ForecastDomain,
  hovered: Sig<number | undefined>,
  focused: Derive<string | undefined>,
) => {
  const { start, end, now, sharedReset } = domain
  const spanMs = Math.max(1, end - start)
  const toX = (at: number) => ((at - start) / spanMs) * width
  const atPct = (time: number) => cssPercent(toX(time) / width)
  const trace = (points: Point[]) => points.map((point, index) => `${index ? 'L' : 'M'}${toX(point.at).toFixed(1)},${toY(point.left).toFixed(1)}`).join(' ')
  const bandOf = (high: Point[], low: Point[]) =>
    `${trace(high)} ${low
      .toReversed()
      .map(point => `L${toX(point.at).toFixed(1)},${toY(point.left).toFixed(1)}`)
      .join(' ')} Z`

  const plotted = series.filter((item): item is ForecastSeries & { forecast: NonNullable<ForecastSeries['forecast']> } => !!item.forecast)
  const single = plotted.length === 1
  const activeKey = () => (single ? plotted[0]!.key : focused.get())
  const isActive = (key: string) => activeKey() === key
  const isDimmed = (key: string) => {
    const active = activeKey()
    return !single && !!active && active !== key
  }

  const SCRUB_THRESHOLD_PX = 6
  let touchOrigin: { x: number; y: number; scrubbing: boolean } | undefined

  const updateHovered = (event: PointerEvent) => {
    if (!(event.currentTarget instanceof Element)) return
    const box = event.currentTarget.getBoundingClientRect()
    const fraction = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
    hovered.set(start + fraction * spanMs)
  }

  const down = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') {
      updateHovered(event)
      return
    }
    touchOrigin = { x: event.clientX, y: event.clientY, scrubbing: false }
  }

  const track = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') {
      updateHovered(event)
      return
    }
    if (!touchOrigin) return
    if (!touchOrigin.scrubbing) {
      const dx = Math.abs(event.clientX - touchOrigin.x)
      const dy = Math.abs(event.clientY - touchOrigin.y)
      if (dx < SCRUB_THRESHOLD_PX || dy > dx) return
      touchOrigin.scrubbing = true
    }
    updateHovered(event)
  }

  const release = () => {
    touchOrigin = undefined
    hovered.set(undefined)
  }

  const leave = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') hovered.set(undefined)
    else release()
  }

  const strokeBase = { fill: 'none', strokeLinejoin: 'round', strokeLinecap: 'round', vectorEffect: 'non-scaling-stroke' } as const

  const ticks = sharedReset
    ? [
        ...ticksOf(start, end)
          .filter(tick => toX(tick.at) / width < lastTick)
          .map(tick => span({ class: 'absolute -translate-x-1/2 whitespace-nowrap', style: { left: atPct(tick.at) } }, kit.metaLine(tick.label))),
        span({ class: 'absolute right-0 whitespace-nowrap' }, kit.metaLine('Reset')),
      ]
    : ticksOf(start, end)
        .filter(tick => {
          const frac = toX(tick.at) / width
          return frac > edgeMargin && frac < 1 - edgeMargin
        })
        .map(tick => span({ class: 'absolute -translate-x-1/2 whitespace-nowrap', style: { left: atPct(tick.at) } }, kit.metaLine(tick.label)))

  return chartFrame(
    kit,
    {
      width,
      height,
      label: `${label} limit left, with forecast`,
      axis: levels.map(level => ({ text: percent(level), top: cssPercent(toY(level) / height) })),
      onPointerDown: down,
      onPointerMove: track,
      onPointerUp: release,
      onPointerCancel: release,
      onPointerLeave: leave,
    },
    [
      levels.map(level => gridLine(width, toY(level))),
      sharedReset && !single
        ? path({
            d: `M${toX(start).toFixed(1)},${toY(1).toFixed(1)} L${toX(end).toFixed(1)},${toY(0).toFixed(1)}`,
            fill: 'none',
            stroke: colorVar('neutral', 500),
            strokeDasharray: DASH,
            vectorEffect: 'non-scaling-stroke',
            opacity: () => (activeKey() ? 0 : 0.7),
          })
        : null,
      ...plotted.map(({ key, color, forecast }) => {
        const { outAt, backAt = forecast.reset } = forecast
        const visible = () => (isActive(key) ? 'visible' : 'hidden')
        return [
          outAt ? rect({ x: toX(outAt), y: 0, width: Math.max(0, toX(backAt) - toX(outAt)), height, fill: colorVar('neutral', 600), fillOpacity: 0.16, visibility: visible }) : null,
          path({ d: trace(forecast.pace), fill: 'none', stroke: colorVar('neutral', 500), strokeDasharray: DASH, vectorEffect: 'non-scaling-stroke', visibility: visible }),
          path({
            d: `${trace(forecast.past)} L${toX(forecast.now).toFixed(1)},${height} L${toX(forecast.start).toFixed(1)},${height} Z`,
            fill: color,
            fillOpacity: 0.08,
            visibility: visible,
          }),
          path({ d: bandOf(forecast.high, forecast.low), fill: color, fillOpacity: 0.08, visibility: visible }),
        ]
      }),
      ...plotted.map(({ key, color, forecast }) => {
        const opacity = () => (isDimmed(key) ? 0.18 : 1)
        const strokeWidth = () => (isActive(key) && !single ? 2.4 : 2)
        const last = forecast.ahead.at(-1)
        const earlyReset = !sharedReset && forecast.reset < end - 60_000 && last
        return [
          path({ d: trace(forecast.past), ...strokeBase, stroke: color, strokeWidth, strokeOpacity: opacity }),
          path({ d: trace(forecast.ahead), ...strokeBase, stroke: color, strokeWidth, strokeDasharray: DASH, strokeOpacity: opacity }),
          earlyReset
            ? line({
                x1: toX(forecast.reset),
                x2: toX(forecast.reset),
                y1: Math.max(top, toY(last.left) - 7),
                y2: Math.min(height, toY(last.left) + 7),
                stroke: color,
                strokeWidth: 1.5,
                strokeOpacity: opacity,
                vectorEffect: 'non-scaling-stroke',
              })
            : null,
        ]
      }),
      line({ x1: toX(now), x2: toX(now), y1: 0, y2: height, stroke: colorVar('neutral', 500), strokeDasharray: '2 3', vectorEffect: 'non-scaling-stroke' }),
      guideLine(() => toX(hovered.get() ?? start), top, height, () => hovered.get() !== undefined),
    ],
    [
      tag(kit, 'Now', atPct(now), toX(now) / width > nowFlip ? '-translate-x-full pr-1' : 'translate-x-1'),
      ...plotted.map(({ key, color, forecast }) =>
        forecast.outAt
          ? div({
              class: 'pointer-events-none absolute bottom-0 h-2 w-2 -translate-x-1/2 translate-y-1/2 rounded-full transition-opacity',
              style: {
                left: atPct(forecast.outAt),
                backgroundColor: color,
                opacity: () => (isDimmed(key) ? '0.18' : '1'),
              },
            })
          : null,
      ),
      ...plotted.map(({ key, color, forecast }) =>
        show(
          () => {
            const at = hovered.get()
            return at !== undefined && pointIn(forecast, at) !== undefined
          },
          () => {
            const marked = () => pointIn(forecast, hovered.get() ?? now) ?? forecast.past[0]!
            return div({
              class: 'pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full transition-opacity',
              style: {
                backgroundColor: color,
                left: () => atPct(marked().at),
                top: () => cssPercent(toY(marked().left) / height),
                opacity: () => (isDimmed(key) ? '0.2' : '1'),
              },
            })
          },
        ),
      ),
    ],
    ticks,
  )
}
