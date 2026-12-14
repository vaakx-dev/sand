import { Children, type ReactNode } from 'react'
import { Control } from '../../../integrations/root'
import type { PcView } from '@sand/devices-contract'
import type { Kit } from '@sand/ui-kit/contract'

import type { PcReport } from '../../contract'
import { amount, clockTime, platformName, share, wholeShare } from '../format'
import { chart } from './chart'
import { usageTable, type Where } from './table'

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

const tiles = ({ cpu, cores, totalBytes, freeBytes }: PcReport) => (
  <div className="grid grid-cols-3 gap-2">
    {tile({ label: 'CPU', figure: share(cpu), detail: `${cores} cores` })}
    {tile({ label: 'Memory', figure: amount(totalBytes - freeBytes), detail: `${wholeShare(1 - freeBytes / totalBytes)} of ${amount(totalBytes)}` })}
    {tile({ label: 'Free', figure: amount(freeBytes), detail: `${wholeShare(freeBytes / totalBytes)} of memory` })}
  </div>
)

const metaOf = (pc: PcView, report: PcReport) => [pc.home ? 'This PC' : '', platformName(pc.platform), amount(report.totalBytes)].filter(Boolean).join(' · ')

const silence = (failed: number) => (
  <span className="ui-section-meta ml-auto flex shrink-0 items-center gap-1.5 text-neutral-400">
    <span className="ui-status-dot bg-neutral-100" />
    {`Not answering since ${clockTime(failed)}`}
  </span>
)

export const pcCard = (
  kit: Kit,
  pc: PcView,
  report: PcReport,
  failed: number | undefined,
  { open, where, toggle }: { open: ReadonlySet<string>; toggle: (key: string) => void; where: Where },
) => (
  <section key={pc.id} className="flex min-w-0 flex-col" aria-label={pc.name}>
    <div className="mb-2 flex items-baseline gap-2 px-1">
      <span className="ui-section-head truncate text-neutral-400">{pc.name}</span>
      {failed === undefined ? (
        <span className="ui-section-meta ml-auto truncate text-neutral-400">{metaOf(pc, report)}</span>
      ) : (
        <>
          <span className="ui-section-meta truncate text-neutral-400">{metaOf(pc, report)}</span>
          {silence(failed)}
        </>
      )}
    </div>
    <div className="flex min-w-0 flex-col gap-3">
      {tiles(report)}
      {chart(report.bars.values)}
      {usageTable(kit, report, { open, where, toggle })}
    </div>
  </section>
)

const statusRow = (key: string, ...children: ReactNode[]) => (
  <div key={key} className="ui-tile flex items-center gap-3 bg-neutral-950 px-4 py-3 text-sm text-neutral-400">
    {Children.toArray(children)}
  </div>
)

export const failedRow = (kit: Kit, pc: PcView, failed: number, retry: () => void) =>
  statusRow(
    pc.id,
    <span className="ui-status-dot shrink-0 bg-neutral-100" />,
    <span className="font-semibold text-neutral-200">{pc.name}</span>,
    <span className="ui-metric text-xs text-neutral-400">{`Not answering since ${clockTime(failed)}`}</span>,
    <Control build={() => kit.linkButton({ class: 'ml-auto text-xs', onClick: retry }, 'Retry')} />,
  )

export const offRow = (kit: Kit, pc: PcView) =>
  statusRow(
    pc.id,
    <span className="ui-status-dot shrink-0 bg-neutral-600" />,
    <span className="font-semibold text-neutral-400">{pc.name}</span>,
    <span>{[platformName(pc.platform), 'off'].filter(Boolean).join(' · ')}</span>,
    pc.seen ? (
      <span className="ui-metric ml-auto flex items-center gap-1.5 text-xs">
        {'last seen'}
        <Control build={() => kit.age(pc.seen!)} />
      </span>
    ) : null,
  )
