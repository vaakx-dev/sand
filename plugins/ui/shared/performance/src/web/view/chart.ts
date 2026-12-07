import { div, span } from '@vaakx-dev/vrui'
import type { Bar } from '../../contract'

const percentHeight = (fraction: number) => ({ height: `${Math.max(2, fraction * 100)}%` })

const pair = (bar: Bar | null) =>
  div(
    { class: 'flex h-full flex-1 items-end gap-px' },
    bar
      ? [
          div({ class: 'flex-1 rounded-t-sm bg-neutral-600', style: percentHeight(bar.cpu) }),
          div({ class: 'flex-1 rounded-t-sm bg-neutral-100 opacity-75', style: percentHeight(bar.memory) }),
        ]
      : null,
  )

const key = (look: string, label: string) => span({ class: 'flex items-center gap-1.5' }, span({ class: ['h-1 w-3 rounded-full', look] }), label)

export const chart = (bars: (Bar | null)[]) =>
  div(
    { class: 'ui-tile flex flex-col gap-2 bg-neutral-950 p-3' },
    div({ class: 'flex gap-4 text-xs text-neutral-500' }, key('bg-neutral-600', 'CPU'), key('bg-neutral-100 opacity-75', 'Memory used')),
    div({ class: 'flex h-20 items-end gap-1 pt-1', role: 'img', 'aria-label': 'CPU and memory over time' }, bars.map(pair)),
  )
