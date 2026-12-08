import type { Kit } from '@sand/ui-kit/contract'
import { div, dynamicChild, span } from '@vaakx-dev/vrui'
import type { Merged } from '../../data/types'
import type { UsageModel } from '../../model'
import { listText } from '../../names'
import { type PageOrigin, pageOrigins, pageRanges } from '../../prefs'
import { rangeLabel } from '../../range'
import { plot } from '../chart/plot'
import { seriesOf } from '../chart/series'
import { usageSection } from '../section'
import { headline, modelList } from './figures'
import { pcFilter } from './pcs'

const periodPicker = ({ segmented }: Kit, model: UsageModel) =>
  segmented(
    pageRanges.map(value => ({ value, label: rangeLabel(value) })),
    model.range,
    value => model.range.set(value),
    { label: 'Period', fill: true, class: 'w-full sm:w-auto' },
  )

const ORIGIN_LABELS: Record<PageOrigin, string> = { all: 'All', sand: 'In sand', outside: 'Outside sand' }

const originPicker = ({ segmented }: Kit, model: UsageModel) =>
  segmented(
    pageOrigins.map(value => ({ value, label: ORIGIN_LABELS[value] })),
    model.origin,
    value => model.origin.set(value),
    { label: 'Where', fill: true, class: 'w-full sm:w-auto' },
  )

const unpricedText = (models: string[]) =>
  models.length > 1
    ? `Leaves out ${listText(models)}, which have no price. Ask sand to add their prices.`
    : `Leaves out ${models[0]}, which has no price. Ask sand to add its price.`

const unpricedNote = ({ unpriced }: Merged) =>
  unpriced.length ? span({ class: 'text-xs text-neutral-500' }, unpricedText(unpriced.map(item => item.model))) : null

const overview = (kit: Kit, usage: Merged) => {
  const { keys, series } = seriesOf(kit, usage)
  return div(
    { class: 'flex flex-col gap-4 md:flex-row md:items-start md:gap-4' },
    div({ class: 'flex min-w-0 shrink-0 flex-col gap-3 md:w-48' }, headline(usage), unpricedNote(usage), modelList(series)),
    div({ class: 'ui-tile min-w-0 flex-1 bg-neutral-950 p-4' }, plot(kit, { bucket: usage.bucket, keys, series })),
  )
}

const spendBody = (kit: Kit, usage: Merged | undefined) => {
  if (!usage) return null
  return usage.total.turns ? overview(kit, usage) : kit.emptyState({ text: 'No usage in this range.' })
}

export const spendSection = (kit: Kit, model: UsageModel) =>
  usageSection(
    'Spend',
    div({ class: 'flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center' }, pcFilter(kit, model), periodPicker(kit, model)),
    div({ class: 'flex w-full sm:w-auto' }, originPicker(kit, model)),
    dynamicChild(model.usage, usage => spendBody(kit, usage)),
  )
