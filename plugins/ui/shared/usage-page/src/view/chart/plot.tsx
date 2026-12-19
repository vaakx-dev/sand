import { useMemo, useRef, useState, type PointerEvent } from 'react'
import { Meta, Swatch } from '../section'
import type { Kit } from '@sand/ui-kit/contract'
import { periodLabel, periodTitle, type UsageBucket } from '@sand/usage/contract'
import { dollars } from '@sand/util'

import { tickText } from '../../format'
import { ChartFrame, gridLine } from './frame'
import { cssPercent, scaleFor } from './scale'
import type { Series } from './series'
import { tooltip, type Hover } from './tooltip'

export interface PlotProps {
  bucket: UsageBucket
  keys: string[]
  series: Series[]
  focused?: string
}

interface PlotHover extends Hover {
  mode: 'mouse' | 'touch'
}

const WIDTH = 960
const HEIGHT = 260
const TOP = 8
const GAP = 0.25
const SCRUB_THRESHOLD_PX = 6

const hoverAt = ({ currentTarget, clientX, clientY, pointerType }: PointerEvent, count: number): PlotHover | undefined => {
  if (!(currentTarget instanceof Element) || !count) return undefined
  const box = currentTarget.getBoundingClientRect()
  const slot = box.width / count
  const index = Math.min(count - 1, Math.max(0, Math.floor((clientX - box.left) / slot)))
  return { index, x: box.left + (index + 0.5) * slot, y: clientY, mode: pointerType === 'mouse' ? 'mouse' : 'touch' }
}

const columnBars = (
  series: Series[],
  index: number,
  x: number,
  width: number,
  toHeight: (value: number) => number,
  focused?: string,
) => {
  let base = HEIGHT
  return series.flatMap(line => {
    const height = toHeight(line.values[index] ?? 0)
    if (height <= 0) return []
    base -= height
    const opacity = focused && focused !== line.key ? line.opacity * 0.18 : line.opacity
    return [<rect key={`${index}:${line.key}`} x={x} y={base} width={width} height={height} fill={line.color} fillOpacity={opacity} />]
  })
}

const columnTotals = (series: Series[], count: number) =>
  Array.from({ length: count }, (_, index) => series.reduce((sum, line) => sum + (line.values[index] ?? 0), 0))

export function Plot({ kit, bucket, keys, series, focused }: PlotProps & { kit: Kit }) {
  const { peak, ticksOfScale, slot, barWidth, axis, ticks } = useMemo(() => {
    const { top, ticks: scaleTicks } = scaleFor(Math.max(0, ...columnTotals(series, keys.length)))
    const toH = (value: number) => (value / top) * (HEIGHT - TOP)
    const slotW = WIDTH / Math.max(1, keys.length)
    const barW = slotW * (1 - GAP)
    const middle = Math.floor((keys.length - 1) / 2)
    return {
      peak: top,
      ticksOfScale: scaleTicks,
      slot: slotW,
      barWidth: barW,
      axis: scaleTicks.map(tick => ({ text: tickText(tick), top: cssPercent((HEIGHT - toH(tick)) / HEIGHT) })),
      ticks: (
        <>
          <Meta>{periodLabel(keys[0] ?? '', bucket)}</Meta>
          {keys.length > 2 && <Meta>{periodLabel(keys[middle] ?? '', bucket)}</Meta>}
          {keys.length > 1 && <Meta>{periodLabel(keys.at(-1) ?? '', bucket)}</Meta>}
        </>
      ),
    }
  }, [series, keys, bucket])

  const staticSvg = useMemo(() => {
    const toHeight = (value: number) => (value / peak) * (HEIGHT - TOP)
    return (
      <g>
        {ticksOfScale.map(tick => gridLine(WIDTH, HEIGHT - toHeight(tick)))}
        {keys.map((_, index) => columnBars(series, index, index * slot + (slot - barWidth) / 2, barWidth, toHeight, focused))}
      </g>
    )
  }, [series, keys, focused, peak, ticksOfScale, slot, barWidth])

  const [hover, setHover] = useState<PlotHover>()
  const touch = useRef<{ x: number; y: number; scrubbing: boolean } | undefined>(undefined)

  const down = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') {
      setHover(hoverAt(event, keys.length))
      return
    }
    touch.current = { x: event.clientX, y: event.clientY, scrubbing: false }
  }

  const track = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') {
      setHover(hoverAt(event, keys.length))
      return
    }
    if (!touch.current) return
    if (!touch.current.scrubbing) {
      const dx = Math.abs(event.clientX - touch.current.x)
      const dy = Math.abs(event.clientY - touch.current.y)
      if (dx < SCRUB_THRESHOLD_PX || dy > dx) return
      touch.current.scrubbing = true
    }
    setHover(hoverAt(event, keys.length))
  }

  const release = () => {
    touch.current = undefined
    setHover(undefined)
  }

  const leave = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') setHover(undefined)
    else release()
  }

  const hoveredKey = hover ? (keys[hover.index] ?? '') : ''
  const touchItems =
    hover?.mode === 'touch'
      ? series
          .map(line => ({ line, value: line.values[hover.index] ?? 0 }))
          .filter(item => item.value > 0)
      : []
  const touchTotal = touchItems.reduce((sum, item) => sum + item.value, 0)

  const overlays = hover ? (
    <>
      <div
        className="pointer-events-none absolute top-0 bottom-0 bg-neutral-100/5"
        style={{
          left: cssPercent((hover.index * slot) / WIDTH),
          width: cssPercent(slot / WIDTH),
        }}
      />
      {hover.mode === 'mouse' && tooltip(kit, hover, hoveredKey, bucket, series)}
    </>
  ) : null

  return (
    <div className="flex flex-col gap-2">
      {hover?.mode === 'touch' && (
        <div className="ui-metric flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs" aria-live="polite">
          <span className="font-medium text-neutral-200">
            {periodTitle(hoveredKey, bucket)} · {dollars(touchTotal)}
          </span>
          {touchItems.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-neutral-400">
              {touchItems.slice(0, 3).map(({ line, value }) => (
                <span key={line.key} className="inline-flex items-center gap-1">
                  <Swatch color={line.color} opacity={line.opacity} />
                  <span>{dollars(value)}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      <ChartFrame
        width={WIDTH}
        height={HEIGHT}
        label={bucket === 'hour' ? 'Hourly cost by model' : 'Daily cost by model'}
        axis={axis}
        onPointerDown={down}
        onPointerMove={track}
        onPointerUp={release}
        onPointerCancel={release}
        onPointerLeave={leave}
        overlays={overlays}
        ticks={ticks}
      >
        {staticSvg}
      </ChartFrame>
    </div>
  )
}
