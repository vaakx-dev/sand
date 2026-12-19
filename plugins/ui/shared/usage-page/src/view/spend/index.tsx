import { useSignal } from '@sand/reactive'
import { useMemo, useState } from 'react'
import { Chooser } from '../chooser'
import type { Props } from '../page'
import type { Kit } from '@sand/ui-kit/contract'

import type { UsageModel } from '../../model'
import { listText } from '../../names'
import { type PageOrigin, pageOrigins, pageRanges } from '../../prefs'
import { rangeLabel } from '../../range'
import { Plot } from '../chart/plot'
import { seriesOf } from '../chart/series'
import { usageTile } from '../section'
import { headline, modelList, resolveFocusedModel } from './figures'

const periodPicker = ({ segmented }: Kit, model: UsageModel) =>
  segmented(
    pageRanges.map(value => ({ value, label: rangeLabel(value) })),
    () => model.range.get(),
    value => model.range.set(value),
    { label: 'Period', fill: true, class: 'flex-1 sm:flex-none sm:w-auto' },
  )

const ORIGIN_LABELS: Record<PageOrigin, string> = { all: 'All', sand: 'Sand', outside: 'Outside' }

const originPicker = ({ segmented }: Kit, model: UsageModel) =>
  segmented(
    pageOrigins.map(value => ({ value, label: ORIGIN_LABELS[value] })),
    () => model.origin.get(),
    value => model.origin.set(value),
    { label: 'Where', fill: true, class: 'flex-1 sm:flex-none sm:w-auto' },
  )

const unpricedText = (models: string[]) =>
  models.length > 1
    ? `Leaves out ${listText(models)}, which have no price. Ask sand to add their prices.`
    : `Leaves out ${models[0]}, which has no price. Ask sand to add its price.`

const SpendSkeleton = () => (
  <div className="flex flex-col gap-4 md:flex-row md:items-start md:gap-4">
    <div className="flex min-w-0 shrink-0 flex-col gap-3 md:w-48">
      {usageTile(
        'gap-2 p-4',
        <div className="h-8 w-24 animate-pulse rounded-sm bg-neutral-800/70" />,
        <div className="h-3.5 w-36 animate-pulse rounded-sm bg-neutral-900" />,
      )}
      {usageTile(
        'gap-2 p-3',
        <div className="h-4 w-full animate-pulse rounded-sm bg-neutral-900" />,
        <div className="h-4 w-5/6 animate-pulse rounded-sm bg-neutral-900" />,
      )}
    </div>
    <div className="ui-tile min-w-0 flex-1 bg-neutral-950 p-4">
      <div className="h-48 w-full animate-pulse rounded-md bg-neutral-900" />
    </div>
  </div>
)

export function SpendSection({ kit, model }: Props) {
  const usage = useSignal(model.usage)
  const busy = useSignal(model.busy)
  const pending = useSignal(model.spendPending)
  const notices = useSignal(model.notices)
  const pcs = useSignal(model.pcs)
  const current = useSignal(model.pc)
  const [pinned, pin] = useState<string>()
  const [preview, peek] = useState<string>()

  const chart = useMemo(() => (usage ? seriesOf(kit, usage) : undefined), [kit, usage])
  const { pinned: validPinned, focused } = chart ? resolveFocusedModel(chart.series, pinned, preview) : { pinned: undefined, focused: undefined }

  const all = { key: '', label: 'All PCs' }
  const options = pcs.map(pc => ({ key: pc.id, label: pc.name, online: pc.online }))
  const selected = options.find(pc => pc.key === current) ?? all

  const body = !usage ? (
    busy ? (
      <SpendSkeleton />
    ) : notices.length ? (
      kit.emptyState({ text: notices.some(notice => notice.pc.online && notice.failure) ? "Couldn't load spend." : 'No cached spend for offline PCs.' })
    ) : (
      kit.emptyState({ text: 'No usage yet.' })
    )
  ) : usage.total.turns && chart ? (
    <div className={['flex flex-col gap-4 transition-opacity md:flex-row md:items-start md:gap-4', pending ? 'opacity-70' : ''].join(' ')}>
      <div className="flex min-w-0 shrink-0 flex-col gap-3 md:w-48">
        {headline(usage)}
        {!!usage.unpriced.length && <span className="text-xs text-neutral-500">{unpricedText(usage.unpriced.map(item => item.model))}</span>}
        {modelList(chart.series, { pinned: validPinned, focused, onPin: pin, onPeek: peek })}
      </div>
      <div className="ui-tile min-w-0 flex-1 bg-neutral-950 p-4">
        <Plot kit={kit} bucket={usage.bucket} keys={chart.keys} series={chart.series} focused={focused} />
      </div>
    </div>
  ) : (
    <div className={pending ? 'opacity-70 transition-opacity' : ''}>{kit.emptyState({ text: 'No usage in this range.' })}</div>
  )

  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="ui-section-head px-1 text-neutral-400">Spend</h2>
            {pending && kit.spinner('sm')}
          </div>
          {pcs.length > 1 && (
            <div className="sm:hidden">
              <Chooser kit={kit} options={[all, ...options]} selected={selected} title="Show spend from" choice={model.pc} right />
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pcs.length > 1 && (
            <div className="hidden sm:block">
              <Chooser kit={kit} options={[all, ...options]} selected={selected} title="Show spend from" choice={model.pc} right />
            </div>
          )}
          {originPicker(kit, model)}
          {periodPicker(kit, model)}
        </div>
      </div>
      {body}
    </section>
  )
}
