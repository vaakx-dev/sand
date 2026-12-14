import type { ReactNode } from 'react'
import { usageTile } from '../section'
import { limitBar, type BarProps } from './bar'

export const framed = (...rows: ReactNode[]) => usageTile('gap-1 p-2', ...rows)

export const windowRow = (bar: BarProps, ...below: ReactNode[]) => (
  <div className="ui-row flex items-center gap-3 px-2 py-2">
    <span className="w-24 shrink-0 truncate text-sm text-neutral-200">{bar.label}</span>
    {limitBar(bar, ...below)}
  </div>
)
