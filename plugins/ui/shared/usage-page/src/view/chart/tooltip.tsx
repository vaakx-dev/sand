import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'
import { Meta, Swatch } from '../section'
import { periodTitle, type UsageBucket } from '@sand/usage/contract'
import type { Kit } from '@sand/ui-kit/contract'

import { dollars } from '@sand/util'

import type { Series } from './series'

export interface Hover {
  index: number
  x: number
  y: number
}

const gap = 12

const placement = ({ x, y }: Pick<Hover, 'x' | 'y'>) => {
  const right = x < innerWidth / 2
  const below = y < innerHeight / 2
  return {
    left: `${right ? x + gap : x - gap}px`,
    top: `${below ? y + gap : y - gap}px`,
    transform: `translate(${right ? '0' : '-100%'}, ${below ? '0' : '-100%'})`,
  }
}

const tipRow = (label: ReactNode, value: string, key: string) => (
  <div key={key} className="flex items-center justify-between gap-4">
    <Meta>{label}</Meta>
    <span className="ui-metric">
      <span className="min-w-0 truncate text-sm font-medium text-neutral-200">{value}</span>
    </span>
  </div>
)
export const tooltip = (kit: Kit, hover: Hover, key: string, bucket: UsageBucket, series: Series[], mode: string) => {
  const valueAt = (line: Series) => line.values[hover.index] ?? 0
  const total = series.reduce((sum, line) => sum + valueAt(line), 0)

  return createPortal(
    <div
      role="tooltip"
      data-usage-theme={mode}
      className={kit.layer.tooltip + ' ui-panel pointer-events-none fixed flex min-w-40 flex-col gap-1 bg-neutral-950 px-3 py-2 whitespace-nowrap shadow-xl'}
      style={placement(hover)}
    >
      <div className="mb-1 flex">
        <Meta>{periodTitle(key, bucket)}</Meta>
      </div>
      {series.filter(valueAt).map(line =>
        tipRow(
          <span className="inline-flex min-w-0 items-center gap-2">
            <Swatch color={line.color} opacity={line.opacity} />
            <span className="truncate">{line.label}</span>
          </span>,
          dollars(valueAt(line)),
          line.key,
        ),
      )}
      {series.length > 1 && <div className="mt-2 font-medium">{tipRow('Total', dollars(total), 'total')}</div>}
    </div>,
    document.body,
  )
}
