import { useSignal } from '@sand/reactive'
import { Control } from '../../integrations/root'
import { Chooser } from '../chooser'
import type { Props } from '../page'
import type { Kit } from '@sand/ui-kit/contract'

import type { Merged } from '../../data/types'
import type { UsageModel } from '../../model'
import { listText } from '../../names'
import { type PageOrigin, pageOrigins, pageRanges } from '../../prefs'
import { rangeLabel } from '../../range'
import { Plot } from '../chart/plot'
import { seriesOf } from '../chart/series'
import { usageSection } from '../section'
import { headline, modelList } from './figures'

const periodPicker = ({ segmented }: Kit, model: UsageModel) =>
  segmented(
    pageRanges.map(value => ({ value, label: rangeLabel(value) })),
    () => model.range.get(),
    value => model.range.set(value),
    { label: 'Period', fill: true, class: 'w-full sm:w-auto' },
  )

const ORIGIN_LABELS: Record<PageOrigin, string> = { all: 'All', sand: 'In sand', outside: 'Outside sand' }

const originPicker = ({ segmented }: Kit, model: UsageModel) =>
  segmented(
    pageOrigins.map(value => ({ value, label: ORIGIN_LABELS[value] })),
    () => model.origin.get(),
    value => model.origin.set(value),
    { label: 'Where', fill: true, class: 'w-full sm:w-auto' },
  )

const unpricedText = (models: string[]) =>
  models.length > 1
    ? `Leaves out ${listText(models)}, which have no price. Ask sand to add their prices.`
    : `Leaves out ${models[0]}, which has no price. Ask sand to add its price.`

export function SpendSection({ kit, model, usage }: Props & { usage: Merged }) {
  const { keys, series } = seriesOf(kit, usage)
  const pcs = useSignal(model.pcs)
  const current = useSignal(model.pc)
  const all = { key: '', label: 'All PCs' }
  const options = pcs.map(pc => ({ key: pc.id, label: pc.name, online: pc.online }))
  const selected = options.find(pc => pc.key === current) ?? all
  return usageSection(
    'Spend',
    <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
      {pcs.length > 1 && <Chooser kit={kit} options={[all, ...options]} selected={selected} title="Show spend from" choose={value => model.pc.set(value)} right />}
      <Control build={() => periodPicker(kit, model)} />
    </div>,
    <div className="flex w-full sm:w-auto">
      <Control build={() => originPicker(kit, model)} />
    </div>,
    usage.total.turns ? (
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:gap-4">
        <div className="flex min-w-0 shrink-0 flex-col gap-3 md:w-48">
          {headline(usage)}
          {!!usage.unpriced.length && <span className="text-xs text-neutral-500">{unpricedText(usage.unpriced.map(item => item.model))}</span>}
          {modelList(series)}
        </div>
        <div className="ui-tile min-w-0 flex-1 bg-neutral-950 p-4">
          <Plot kit={kit} bucket={usage.bucket} keys={keys} series={series} />
        </div>
      </div>
    ) : (
      <Control build={() => kit.emptyState({ text: 'No usage in this range.' })} />
    ),
  )
}
