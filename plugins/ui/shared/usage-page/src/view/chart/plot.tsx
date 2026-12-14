import { useSandTheme } from '@sand/ui'
import { useState, type PointerEvent } from 'react'
import { Meta } from '../section'
import type { Kit } from '@sand/ui-kit/contract'
import { periodLabel, type UsageBucket } from '@sand/usage/contract'

import { tickText } from '../../format'
import { ChartFrame, gridLine } from './frame'
import { cssPercent, scaleFor } from './scale'
import type { Series } from './series'
import { tooltip, type Hover } from './tooltip'

export interface PlotProps {
  bucket: UsageBucket
  keys: string[]
  series: Series[]
}

const WIDTH = 960
const HEIGHT = 260
const TOP = 8
const GAP = 0.25

const hoverAt = ({ currentTarget, clientX, clientY }: PointerEvent, count: number): Hover | undefined => {
  if (!(currentTarget instanceof Element) || !count) return undefined
  const box = currentTarget.getBoundingClientRect()
  const slot = box.width / count
  const index = Math.min(count - 1, Math.max(0, Math.floor((clientX - box.left) / slot)))
  return { index, x: box.left + (index + 0.5) * slot, y: clientY }
}

const columnBars = (series: Series[], index: number, x: number, width: number, toHeight: (value: number) => number) => {
  let base = HEIGHT
  return series.flatMap(line => {
    const height = toHeight(line.values[index] ?? 0)
    if (height <= 0) return []
    base -= height
    return [<rect key={line.key} x={x} y={base} width={width} height={height} fill={line.color} fillOpacity={line.opacity} />]
  })
}

const columnTotals = (series: Series[], count: number) =>
  Array.from({ length: count }, (_, index) => series.reduce((sum, line) => sum + (line.values[index] ?? 0), 0))

export function Plot({ kit, bucket, keys, series }: PlotProps & { kit: Kit }) {
  const { mode } = useSandTheme()
  const { top: peak, ticks: ticksOfScale } = scaleFor(Math.max(0, ...columnTotals(series, keys.length)))
  const toHeight = (value: number) => (value / peak) * (HEIGHT - TOP)
  const slot = WIDTH / Math.max(1, keys.length)
  const barWidth = slot * (1 - GAP)

  const [hover, setHover] = useState<Hover>()
  const middle = Math.floor((keys.length - 1) / 2)
  const ticks = (
    <>
      <Meta>{periodLabel(keys[0] ?? '', bucket)}</Meta>
      {keys.length > 2 && <Meta>{periodLabel(keys[middle] ?? '', bucket)}</Meta>}
      {keys.length > 1 && <Meta>{periodLabel(keys.at(-1) ?? '', bucket)}</Meta>}
    </>
  )
  return (
    <ChartFrame
      width={WIDTH}
      height={HEIGHT}
      label="Daily cost by model"
      axis={ticksOfScale.map(tick => ({ text: tickText(tick), top: cssPercent((HEIGHT - toHeight(tick)) / HEIGHT) }))}
      onPointerMove={event => setHover(hoverAt(event, keys.length))}
      onPointerLeave={() => setHover(undefined)}
      overlays={hover && tooltip(kit, hover, keys[hover.index] ?? '', bucket, series, mode)}
      ticks={ticks}
    >
      {ticksOfScale.map(tick => gridLine(WIDTH, HEIGHT - toHeight(tick)))}
      {keys.map((_, index) => columnBars(series, index, index * slot + (slot - barWidth) / 2, barWidth, toHeight))}
    </ChartFrame>
  )
}
