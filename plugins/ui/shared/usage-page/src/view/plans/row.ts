import { div, span, type Child } from '@vaakx-dev/vrui'
import { usageTile } from '../section'
import { limitBar, type BarProps } from './bar'

export const framed = (...rows: Child[]) => usageTile('gap-1 p-2', ...rows)

export const windowRow = (bar: BarProps, ...below: Child[]) =>
  div(
    { class: 'ui-row flex items-center gap-3 px-2 py-2' },
    span({ class: 'w-24 shrink-0 truncate text-sm text-neutral-200' }, bar.label),
    limitBar(bar, ...below),
  )
