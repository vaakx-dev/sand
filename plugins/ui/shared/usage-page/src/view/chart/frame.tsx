import type { PointerEvent, ReactNode } from 'react'
import { Meta } from '../section'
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

export const gridLine = (width: number, y: number) => (
  <line key={y} x1={0} x2={width} y1={y} y2={y} stroke="var(--vrui-color-neutral-800)" vectorEffect="non-scaling-stroke" />
)
export function ChartFrame({
  width,
  height,
  label,
  axis,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onPointerLeave,
  children,
  overlays,
  ticks,
}: FrameProps & { children: ReactNode; overlays: ReactNode; ticks: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <div className="relative h-48 w-12 shrink-0">
          {axis.map(({ text, top }) => (
            <span key={top} className="ui-metric absolute right-0 -translate-y-1/2 whitespace-nowrap" style={{ top }}>
              <Meta>{text}</Meta>
            </span>
          ))}
        </div>
        <div
          className="relative h-48 min-w-0 flex-1 cursor-default"
          style={{ touchAction: 'pan-y' }}
          onPointerDown={onPointerDown ?? onPointerMove}
          {...{ onPointerMove, onPointerUp, onPointerCancel, onPointerLeave }}
        >
          <svg viewBox={'0 0 ' + width + ' ' + height} preserveAspectRatio="none" width="100%" height="100%" role="img" aria-label={label}>
            {children}
          </svg>
          {overlays}
        </div>
      </div>
      <div className="flex gap-2">
        <span className="w-12 shrink-0" />
        <div className="relative flex h-4 min-w-0 flex-1 justify-between">{ticks}</div>
      </div>
    </div>
  )
}
