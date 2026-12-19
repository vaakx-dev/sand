import type { Usage } from '@sand/accounts/contract'
import { tokensOf } from '@sand/usage/contract'
import { dollars, percent, tokens } from '@sand/util'

import type { Merged } from '../../data/types'
import type { Series } from '../chart/series'
import { usageTile, Swatch } from '../section'

const count = new Intl.NumberFormat('en')
const BILLED_EPSILON = 0.005

export const cacheHitRate = ({ input, cacheRead, cacheWrite }: Usage) => {
  const totalInput = input + cacheRead + cacheWrite
  return totalInput > 0 && cacheRead > 0 ? cacheRead / totalInput : undefined
}

export const headline = ({ total }: Merged) => {
  const differs = Math.abs(total.billed - total.cost) >= BILLED_EPSILON
  const cacheHit = cacheHitRate(total.usage)
  const priceLine = differs ? `API value · ${dollars(total.billed)} billed` : 'At API prices'
  const detail = [
    `${count.format(total.turns)} turns`,
    `${tokens(tokensOf(total.usage))} tokens`,
    ...(cacheHit !== undefined ? [`${percent(cacheHit)} cached`] : []),
  ].join(' · ')

  return usageTile(
    'gap-1 p-4',
    <span className="ui-metric text-3xl font-semibold text-neutral-100">{dollars(total.cost)}</span>,
    <span className={differs ? 'ui-metric text-xs text-neutral-300' : 'ui-metric text-xs text-neutral-500'}>{priceLine}</span>,
    <span className="ui-metric text-xs text-neutral-500">{detail}</span>,
  )
}

export interface ModelFocus {
  pinned?: string
  focused?: string
  onPin(key?: string): void
  onPeek(key?: string): void
}

export const resolveFocusedModel = (series: Pick<Series, 'key'>[], pinned?: string, preview?: string) => {
  const valid = (key?: string) => (key && series.some(line => line.key === key) ? key : undefined)
  const validPinned = valid(pinned)
  return { pinned: validPinned, focused: validPinned ?? valid(preview) }
}

export const modelList = (series: Series[], focus?: ModelFocus) => {
  const sum = series.reduce((total, line) => total + line.total, 0)
  const interactive = !!focus && series.length > 1
  return usageTile(
    'gap-px p-2',
    series.map(line => {
      const content = (
        <>
          <Swatch color={line.color} opacity={line.opacity} />
          <span className="min-w-0 truncate text-neutral-200">{line.label}</span>
          <span className="ui-metric text-xs text-neutral-500">{sum ? percent(line.total / sum) : ''}</span>
          <span className="ui-metric ml-auto text-neutral-100">{dollars(line.total)}</span>
        </>
      )
      if (!interactive) {
        return (
          <div key={line.key} className="ui-row flex items-center gap-2 px-2 py-1.5 text-sm">
            {content}
          </div>
        )
      }
      const isPinned = focus.pinned === line.key
      const isDimmed = !!focus.focused && focus.focused !== line.key
      return (
        <button
          key={line.key}
          type="button"
          aria-pressed={isPinned}
          className={[
            'ui-row flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-all',
            isPinned ? 'bg-neutral-900' : 'hover:bg-neutral-900/70',
            isDimmed ? 'opacity-45' : '',
          ].join(' ')}
          onClick={() => focus.onPin(isPinned ? undefined : line.key)}
          onPointerEnter={event => {
            if (event.pointerType === 'mouse') focus.onPeek(line.key)
          }}
          onPointerLeave={event => {
            if (event.pointerType === 'mouse') focus.onPeek(undefined)
          }}
        >
          {content}
        </button>
      )
    }),
  )
}
