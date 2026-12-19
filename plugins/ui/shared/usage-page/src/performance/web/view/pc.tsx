import { Children, type ReactNode, useState } from 'react'
import type { PcView } from '@sand/devices-contract'
import type { Kit } from '@sand/ui-kit/contract'

import { useSignal } from '@sand/reactive'
import type { Model } from '../model'
import type { Snapshot } from '../../contract'
import { amount, platformName, share, wholeShare } from '../format'
import { Chart } from './chart'
import { usageTable } from './table'

interface Tile {
  label: string
  figure: string
  detail: string
}

const tile = ({ label, figure, detail }: Tile) => (
  <div className="ui-tile flex min-w-0 flex-col bg-neutral-950 px-3 py-3 sm:px-4">
    <div className="truncate text-xs font-medium text-neutral-400">{label}</div>
    <div className="ui-metric mt-1.5 truncate text-xl font-semibold text-neutral-100">{figure}</div>
    <div className="ui-metric mt-1 truncate text-xs text-neutral-400">{detail}</div>
  </div>
)

const tiles = ({ cpu, cores, totalBytes, freeBytes }: Snapshot) => (
  <div className="grid grid-cols-3 gap-2">
    {tile({ label: 'CPU', figure: share(cpu), detail: `${cores} cores` })}
    {tile({ label: 'Memory', figure: amount(totalBytes - freeBytes), detail: `${wholeShare(1 - freeBytes / totalBytes)} of ${amount(totalBytes)}` })}
    {tile({ label: 'Free', figure: amount(freeBytes), detail: `${wholeShare(freeBytes / totalBytes)} of memory` })}
  </div>
)

const metaOf = (pc: PcView, report: Snapshot) => [pc.home ? 'This PC' : '', platformName(pc.platform), amount(report.totalBytes)].filter(Boolean).join(' · ')

const statusRow = (key: string, ...children: ReactNode[]) => (
  <div key={key} className="ui-tile flex items-center gap-3 bg-neutral-950 px-4 py-3 text-sm text-neutral-400">
    {Children.toArray(children)}
  </div>
)

export function PcCard({ kit, pc, model }: { kit: Kit; pc: PcView; model: Model }) {
  const { data, error } = useSignal(model.state(pc.id))
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const toggle = (key: string) => setOpen(keys => (keys.has(key) ? new Set([...keys].filter(found => found !== key)) : new Set([...keys, key])))
  const report = data?.report
  const failure =
    error &&
    statusRow(
      pc.id,
      <span className="font-semibold text-neutral-200">{report ? 'Last known values' : pc.name}</span>,
      <span className="min-w-0 text-xs break-words">{error}</span>,
      kit.linkButton({ class: 'ml-auto text-xs', onClick: () => model.retry(pc.id) }, 'Retry'),
    )
  if (!report) return failure || kit.loadingState()
  return (
    <section className="flex min-w-0 flex-col" aria-label={pc.name}>
      <div className="mb-2 flex items-baseline gap-2 px-1">
        <span className="ui-section-head truncate text-neutral-400">{pc.name}</span>
        <span className="ui-section-meta ml-auto truncate text-neutral-400">{metaOf(pc, report)}</span>
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        {failure}
        {tiles(report)}
        <Chart model={model} report={report} legacyRange={data.range} />
        {usageTable(kit, report, { open, toggle, where: place => model.where(place, pc.id) })}
      </div>
    </section>
  )
}

export const offRow = (kit: Kit, pc: PcView) =>
  statusRow(
    pc.id,
    <span className="ui-status-dot shrink-0 bg-neutral-600" />,
    <span className="font-semibold text-neutral-400">{pc.name}</span>,
    <span>{[platformName(pc.platform), 'off'].filter(Boolean).join(' · ')}</span>,
    pc.seen ? (
      <span className="ui-metric ml-auto flex items-center gap-1.5 text-xs">
        {'last seen'}
        {kit.age(pc.seen!)}
      </span>
    ) : null,
  )
