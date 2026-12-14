import { percent } from '@sand/util'
import { Fragment, useRef, type PointerEvent } from 'react'
import type { Point } from '@sand/usage/contract'
import { Meta } from '../section'
import { ChartFrame, gridLine } from '../chart/frame'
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
  const activeKey = () => (single ? plotted[0]!.key : focused)
  const isActive = (key: string) => activeKey() === key
  const isDimmed = (key: string) => {
    const active = activeKey()
    return !single && !!active && active !== key
  }

  const SCRUB_THRESHOLD_PX = 6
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

  const strokeBase = { fill: 'none', strokeLinejoin: 'round', strokeLinecap: 'round', vectorEffect: 'non-scaling-stroke' } as const

  const ticks = ticksOf(start, end).filter(tick => {
    const fraction = toX(tick.at) / width
    return sharedReset ? fraction < lastTick : fraction > edgeMargin && fraction < 1 - edgeMargin
  })
  const labels = (
    <>
      {ticks.map(tick => (
        <span key={tick.at} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: atPct(tick.at) }}>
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
  const overlays = (
    <>
      <span
        className={'pointer-events-none absolute top-0 ' + (toX(now) / width > nowFlip ? '-translate-x-full pr-1' : 'translate-x-1')}
        style={{ left: atPct(now) }}
      >
        <Meta>Now</Meta>
      </span>
      {plotted.map(({ key, color, forecast }) =>
        forecast.outAt ? (
          <div
            key={key}
            className="pointer-events-none absolute bottom-0 h-2 w-2 -translate-x-1/2 translate-y-1/2 rounded-full transition-opacity"
            style={{ left: atPct(forecast.outAt), backgroundColor: color, opacity: isDimmed(key) ? 0.18 : 1 }}
          />
        ) : null,
      )}
      {hovered !== undefined &&
        plotted.map(({ key, color, forecast }) => {
          const marked = pointIn(forecast, hovered)
          return marked ? (
            <div
              key={key}
              className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full transition-opacity"
              style={{ backgroundColor: color, left: atPct(marked.at), top: cssPercent(toY(marked.left) / height), opacity: isDimmed(key) ? 0.2 : 1 }}
            />
          ) : null
        })}
    </>
  )
  return (
    <ChartFrame
      width={width}
      height={height}
      label={title + ' limit left, with forecast'}
      axis={levels.map(level => ({ text: percent(level), top: cssPercent(toY(level) / height) }))}
      onPointerDown={down}
      onPointerMove={track}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={leave}
      ticks={labels}
      overlays={overlays}
    >
      {levels.map(level => gridLine(width, toY(level)))}
      {sharedReset && !single && !activeKey() && (
        <line
          x1={toX(start)}
          y1={toY(1)}
          x2={toX(end)}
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
                x={toX(outAt)}
                y={0}
                width={Math.max(0, toX(backAt) - toX(outAt))}
                height={height}
                className="text-neutral-600"
                fill="currentColor"
                fillOpacity={0.16}
              />
            ) : null}
            <path d={trace(forecast.pace)} fill="none" stroke="currentColor" className="text-neutral-500" strokeDasharray={DASH} vectorEffect="non-scaling-stroke" />
            <path
              d={`${trace(forecast.past)} L${toX(forecast.now).toFixed(1)},${height} L${toX(forecast.start).toFixed(1)},${height} Z`}
              fill={color}
              fillOpacity={0.08}
            />
            <path d={bandOf(forecast.high, forecast.low)} fill={color} fillOpacity={0.08} />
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
            <path d={trace(forecast.ahead)} {...style} strokeDasharray={DASH} />
            {!sharedReset && forecast.reset < end - 60000 && last && (
              <line
                x1={toX(forecast.reset)}
                x2={toX(forecast.reset)}
                y1={Math.max(top, toY(last.left) - 7)}
                y2={Math.min(height, toY(last.left) + 7)}
                stroke={color}
                strokeWidth={1.5}
                strokeOpacity={strokeOpacity}
                vectorEffect="non-scaling-stroke"
              />
            )}
          </Fragment>
        )
      })}
      <line
        x1={toX(now)}
        x2={toX(now)}
        y1={0}
        y2={height}
        stroke="currentColor"
        className="text-neutral-500"
        strokeDasharray="2 3"
        vectorEffect="non-scaling-stroke"
      />
      {hovered !== undefined && (
        <line x1={toX(hovered)} x2={toX(hovered)} y1={top} y2={height} stroke="currentColor" className="text-neutral-500" vectorEffect="non-scaling-stroke" />
      )}
    </ChartFrame>
  )
}
