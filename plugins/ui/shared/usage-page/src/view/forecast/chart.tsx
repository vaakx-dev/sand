import { sameReset } from '@sand/accounts/contract'
import { percent } from '@sand/util'
import { Fragment, useMemo, useRef, type PointerEvent } from 'react'
import type { Point } from '@sand/usage/contract'
import { Meta } from '../section'
import { ChartFrame, gridLine } from '../chart/frame'
import { cssPercent } from '../chart/scale'
import { type ForecastDomain, type ForecastSeries, pointIn } from './model'
import { ticksOf } from './ticks'

export const DASH = '5 4'

const WIDTH = 1000
const HEIGHT = 170
const TOP = 28
const LEVELS = [1, 0.5, 0]
const timeText = (at: number) => new Date(at).toLocaleString('en', { weekday: 'short', hour: 'numeric', minute: '2-digit' })
const NOW_FLIP = 0.7
const LAST_TICK = 0.82
const EDGE_MARGIN = 0.04
const SCRUB_THRESHOLD_PX = 6

const toY = (left: number) => HEIGHT - left * (HEIGHT - TOP)
const strokeBase = { fill: 'none', strokeLinejoin: 'round', strokeLinecap: 'round', vectorEffect: 'non-scaling-stroke' } as const
const axis = LEVELS.map(level => ({ text: percent(level), top: cssPercent(toY(level) / HEIGHT) }))

interface Props {
  title: string
  series: ForecastSeries[]
  domain: ForecastDomain
  hovered?: number
  hover: (value?: number) => void
  focused?: string
}

export function ForecastChart({ title, series, domain, hovered, hover, focused }: Props) {
  const { start, end, now, sharedReset } = domain
  const spanMs = Math.max(1, end - start)
  const toX = (at: number) => ((at - start) / spanMs) * WIDTH
  const atPct = (time: number) => cssPercent(toX(time) / WIDTH)

  const plotted = useMemo(
    () => series.filter((item): item is ForecastSeries & { forecast: NonNullable<ForecastSeries['forecast']> } => !!item.forecast),
    [series],
  )
  const single = plotted.length === 1
  const activeKey = single ? plotted[0]!.key : focused

  const touch = useRef<{ x: number; y: number; scrubbing: boolean } | undefined>(undefined)

  const updateHovered = (event: PointerEvent) => {
    if (!(event.currentTarget instanceof Element)) return
    const box = event.currentTarget.getBoundingClientRect()
    const fraction = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
    hover(start + fraction * spanMs)
  }

  const down = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') {
      updateHovered(event)
      return
    }
    touch.current = { x: event.clientX, y: event.clientY, scrubbing: false }
  }

  const track = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') {
      updateHovered(event)
      return
    }
    if (!touch.current) return
    if (!touch.current.scrubbing) {
      const dx = Math.abs(event.clientX - touch.current.x)
      const dy = Math.abs(event.clientY - touch.current.y)
      if (dx < SCRUB_THRESHOLD_PX || dy > dx) return
      touch.current.scrubbing = true
    }
    updateHovered(event)
  }

  const release = () => {
    touch.current = undefined
    hover(undefined)
  }

  const leave = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') hover(undefined)
    else release()
  }

  const labels = useMemo(() => {
    const xOf = (at: number) => ((at - start) / spanMs) * WIDTH
    const pctOf = (time: number) => cssPercent(xOf(time) / WIDTH)
    const ticks = ticksOf(start, end).filter(tick => {
      const fraction = xOf(tick.at) / WIDTH
      return sharedReset ? fraction < LAST_TICK : fraction > EDGE_MARGIN && fraction < 1 - EDGE_MARGIN
    })
    return (
      <>
        {ticks.map((tick, index) => (
          <span
            key={tick.at}
            className={'absolute -translate-x-1/2 whitespace-nowrap' + (index % 2 || (sharedReset && xOf(tick.at) / WIDTH > 0.65) ? ' hidden sm:inline' : '')}
            style={{ left: pctOf(tick.at) }}
          >
            <Meta>{tick.label}</Meta>
          </span>
        ))}
        {sharedReset && (
          <span className="absolute right-0 whitespace-nowrap">
            <Meta>Reset</Meta>
          </span>
        )}
      </>
    )
  }, [start, end, spanMs, sharedReset])

  const staticSvg = useMemo(() => {
    const xOf = (at: number) => ((at - start) / spanMs) * WIDTH
    const trace = (points: Point[]) => points.map((point, index) => `${index && !point.breakBefore ? 'L' : 'M'}${xOf(point.at).toFixed(1)},${toY(point.left).toFixed(1)}`).join(' ')
    const bandOf = (high: Point[], low: Point[]) =>
      `${trace(high)} ${low
        .toReversed()
        .map(point => `L${xOf(point.at).toFixed(1)},${toY(point.left).toFixed(1)}`)
        .join(' ')} Z`
    const isActive = (key: string) => activeKey === key
    const isDimmed = (key: string) => !single && !!activeKey && activeKey !== key

    return (
      <g>
        {LEVELS.map(level => gridLine(WIDTH, toY(level)))}
        {sharedReset && !single && !activeKey && (
          <line
            x1={xOf(plotted[0]!.forecast.pace[0]?.at ?? start)}
            y1={toY(1)}
            x2={xOf(end)}
            y2={toY(0)}
            stroke="currentColor"
            className="text-neutral-500"
            strokeDasharray={DASH}
            vectorEffect="non-scaling-stroke"
            opacity={0.7}
          />
        )}
        {plotted.map(({ key, color, forecast }) => {
          if (!isActive(key)) return null
          const { outAt, backAt = forecast.reset } = forecast
          return (
            <Fragment key={key}>
              {outAt ? (
                <rect
                  x={xOf(outAt)}
                  y={TOP}
                  width={Math.max(0, xOf(backAt) - xOf(outAt))}
                  height={HEIGHT - TOP}
                  className="text-neutral-600"
                  fill="currentColor"
                  fillOpacity={0.16}
                />
              ) : null}
              <path d={trace(forecast.pace)} fill="none" stroke="currentColor" className="text-neutral-500" strokeDasharray={DASH} vectorEffect="non-scaling-stroke" />
              {forecast.ahead.length > 0 && <path d={bandOf(forecast.high, forecast.low)} fill={color} fillOpacity={0.08} />}
            </Fragment>
          )
        })}
        {plotted.map(({ key, color, forecast }) => {
          const strokeOpacity = isDimmed(key) ? 0.18 : 1
          const strokeWidth = isActive(key) && !single ? 2.4 : 2
          const last = forecast.ahead.at(-1)
          const style = { ...strokeBase, stroke: color, strokeWidth, strokeOpacity }
          return (
            <Fragment key={key}>
              <path d={trace(forecast.past)} {...style} />
              {last && <path d={trace(forecast.ahead)} {...style} strokeDasharray={DASH} />}
            </Fragment>
          )
        })}
        <line
          x1={xOf(now)}
          x2={xOf(now)}
          y1={TOP}
          y2={HEIGHT}
          stroke="currentColor"
          className="text-neutral-500"
          strokeDasharray="2 3"
          vectorEffect="non-scaling-stroke"
        />
      </g>
    )
  }, [plotted, start, end, now, spanMs, sharedReset, single, activeKey])

  const staticOverlays = useMemo(() => {
    const xOf = (at: number) => ((at - start) / spanMs) * WIDTH
    const pctOf = (time: number) => cssPercent(xOf(time) / WIDTH)
    const isDimmed = (key: string) => !single && !!activeKey && activeKey !== key
    return (
      <>
        {plotted.map(({ key, color, forecast }) => {
          const style = { backgroundColor: color, opacity: isDimmed(key) ? 0.18 : 1 }
          const last = forecast.ahead.at(-1)
          const position = (point: Point, radius: number, width = 2 * radius) => ({
            ...style,
            height: 2 * radius,
            width,
            left: pctOf(point.at),
            top: `clamp(calc(${cssPercent(TOP / HEIGHT)} + ${radius}px), ${cssPercent(toY(point.left) / HEIGHT)}, calc(100% - ${radius}px))`,
          })
          return (
            <Fragment key={key}>
              {forecast.past.map((point, index) => index === 0 || point.breakBefore || point.refill !== undefined ? (
                <div
                  key={index}
                  title={point.refill !== undefined ? 'Quota reset' : undefined}
                  className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full"
                  style={position(point, 3)}
                />
              ) : null)}
              {!sharedReset && !sameReset(forecast.reset, end) && last && (
                <div className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full" style={position(last, 6, 2)} />
              )}
              {forecast.outAt && (
                <div
                  className="pointer-events-none absolute bottom-0 h-2 w-2 -translate-x-1/2 translate-y-1/2 rounded-full transition-opacity"
                  style={{ ...style, left: pctOf(forecast.outAt) }}
                />
              )}
            </Fragment>
          )
        })}
      </>
    )
  }, [plotted, start, end, spanMs, sharedReset, single, activeKey])

  const isDimmed = (key: string) => !single && !!activeKey && activeKey !== key

  const nowOffset = toX(now) / WIDTH > NOW_FLIP ? '-translate-x-full pr-1' : 'translate-x-1'
  const overlays = (
    <>
      {staticOverlays}
      <span
        aria-live="polite"
        className={'pointer-events-none absolute top-0 whitespace-nowrap ' + (hovered === undefined ? nowOffset : '')}
        style={{ left: hovered === undefined ? atPct(now) : undefined }}
      >
        <Meta>{hovered === undefined ? 'Now' : timeText(hovered) + (hovered > now ? ' · forecast' : '')}</Meta>
      </span>
      {hovered !== undefined && (
        <div
          className="pointer-events-none absolute bottom-0 w-px bg-neutral-500"
          style={{ left: atPct(hovered), top: cssPercent(TOP / HEIGHT) }}
        />
      )}
      {hovered !== undefined &&
        plotted.map(({ key, color, forecast }) => {
          const marked = pointIn(forecast, hovered)
          return marked ? (
            <div
              key={key}
              className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full transition-opacity"
              style={{ backgroundColor: color, left: atPct(marked.at), top: cssPercent(toY(marked.left) / HEIGHT), opacity: isDimmed(key) ? 0.2 : 1 }}
            />
          ) : null
        })}
    </>
  )

  return (
    <ChartFrame
      width={WIDTH}
      height={HEIGHT}
      label={title + ' limit left, with forecast'}
      axis={axis}
      onPointerDown={down}
      onPointerMove={track}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={leave}
      ticks={labels}
      overlays={overlays}
    >
      {staticSvg}
    </ChartFrame>
  )
}
