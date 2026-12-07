import { tokensOf } from '@sand/usage/contract'
import { dollars, percent, tokens } from '@sand/util'
import { div, span } from '@vaakx-dev/vrui'
import type { Merged } from '../../data/types'
import { swatch } from '../../look'
import type { Series } from '../chart/series'
import { usageTile } from '../section'

const count = new Intl.NumberFormat('en')

export const headline = ({ total }: Merged) =>
  usageTile(
    'gap-1.5 p-4',
    span({ class: 'ui-metric text-3xl font-semibold text-neutral-100' }, dollars(total.cost)),
    span({ class: 'ui-metric text-xs text-neutral-500' }, `At API prices · ${count.format(total.turns)} turns · ${tokens(tokensOf(total.usage))} tokens`),
  )

export const modelList = (series: Series[]) => {
  const sum = series.reduce((total, line) => total + line.total, 0)
  return usageTile(
    'gap-px p-2',
    series.map(line =>
      div(
        { class: 'ui-row flex items-center gap-2 px-2 py-1.5 text-sm' },
        swatch(line),
        span({ class: 'min-w-0 truncate text-neutral-200' }, line.label),
        span({ class: 'ui-metric text-xs text-neutral-500' }, sum ? percent(line.total / sum) : ''),
        span({ class: 'ui-metric ml-auto text-neutral-100' }, dollars(line.total)),
      ),
    ),
  )
}
