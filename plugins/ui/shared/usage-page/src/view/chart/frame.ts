import type { Kit } from '@sand/ui-kit/contract'
import { colorVar, div, line, span, svg, type Child } from '@vaakx-dev/vrui'

export interface AxisLabel {
  text: string
  top: string
}

export interface FrameProps {
  width: number
  height: number
  label: string
  axis: AxisLabel[]
  onPointerDown?(event: PointerEvent): void
  onPointerMove(event: PointerEvent): void
  onPointerUp?(event: PointerEvent): void
  onPointerCancel?(event: PointerEvent): void
  onPointerLeave(event: PointerEvent): void
}

const axisLabel = ({ metaLine }: Kit, { text, top }: AxisLabel) =>
  span({ class: 'ui-metric absolute right-0 -translate-y-1/2 whitespace-nowrap', style: { top } }, metaLine(text))

export const gridLine = (width: number, y: number) => line({ x1: 0, x2: width, y1: y, y2: y, stroke: colorVar('neutral', 800), vectorEffect: 'non-scaling-stroke' })

export const guideLine = (x: () => number, from: number, to: number, shown: () => boolean) =>
  line({ x1: x, x2: x, y1: from, y2: to, stroke: colorVar('neutral', 500), vectorEffect: 'non-scaling-stroke', visibility: () => (shown() ? 'visible' : 'hidden') })

export const chartFrame = (
  kit: Kit,
  { width, height, label, axis, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onPointerLeave }: FrameProps,
  drawing: Child[],
  overlays: Child[],
  ticks: Child[],
) =>
  div(
    { class: 'flex flex-col gap-2' },
    div(
      { class: 'flex gap-2' },
      div({ class: 'relative h-48 w-12 shrink-0' }, axis.map(label => axisLabel(kit, label))),
      div(
        {
          class: 'relative h-48 min-w-0 flex-1 cursor-default',
          style: { touchAction: 'pan-y' },
          onPointerDown: onPointerDown ?? onPointerMove,
          onPointerMove,
          ...(onPointerUp && { onPointerUp }),
          ...(onPointerCancel && { onPointerCancel }),
          onPointerLeave,
        },
        svg({ viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', width: '100%', height: '100%', role: 'img', 'aria-label': label }, ...drawing),
        ...overlays,
      ),
    ),
    div(
      { class: 'flex gap-2' },
      span({ class: 'w-12 shrink-0' }),
      div({ class: 'relative flex h-4 min-w-0 flex-1 justify-between' }, ...ticks),
    ),
  )
