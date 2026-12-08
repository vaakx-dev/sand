import type { PcView } from '@sand/devices-contract'
import type { Kit } from '@sand/ui-kit/contract'
import { div, section, type Sig, span } from '@vaakx-dev/vrui'
import type { PcReport } from '../../contract'
import { amount, clockTime, platformName, share, wholeShare } from '../format'
import { chart } from './chart'
import { usageTable, type Where } from './table'

interface Tile {
  label: string
  figure: string
  detail: string
}

const tile = ({ label, figure, detail }: Tile) =>
  div(
    { class: 'ui-tile flex min-w-0 flex-col bg-neutral-950 px-3 py-3 sm:px-4' },
    div({ class: 'truncate text-xs font-medium text-neutral-400' }, label),
    div({ class: 'ui-metric mt-1.5 truncate text-xl font-semibold text-neutral-100' }, figure),
    div({ class: 'ui-metric mt-1 truncate text-xs text-neutral-400' }, detail),
  )

const tiles = ({ cpu, cores, totalBytes, freeBytes }: PcReport) =>
  div(
    { class: 'grid grid-cols-3 gap-2' },
    tile({ label: 'CPU', figure: share(cpu), detail: `${cores} cores` }),
    tile({ label: 'Memory', figure: amount(totalBytes - freeBytes), detail: `${wholeShare(1 - freeBytes / totalBytes)} of ${amount(totalBytes)}` }),
    tile({ label: 'Free', figure: amount(freeBytes), detail: `${wholeShare(freeBytes / totalBytes)} of memory` }),
  )

const metaOf = (pc: PcView, report: PcReport) => [pc.home ? 'This PC' : '', platformName(pc.platform), amount(report.totalBytes)].filter(Boolean).join(' · ')

const silence = (failed: number) =>
  span(
    { class: 'ui-section-meta ml-auto flex shrink-0 items-center gap-1.5 text-neutral-400' },
    span({ class: 'ui-status-dot bg-neutral-100' }),
    `Not answering since ${clockTime(failed)}`,
  )

export const pcCard = (kit: Kit, pc: PcView, report: PcReport, failed: number | undefined, { open, where }: { open: Sig<ReadonlySet<string>>; where: Where }) =>
  section(
    { class: 'flex min-w-0 flex-col', 'aria-label': pc.name },
    div(
      { class: 'mb-2 flex items-baseline gap-2 px-1' },
      span({ class: 'ui-section-head truncate text-neutral-400' }, pc.name),
      failed === undefined
        ? span({ class: 'ui-section-meta ml-auto truncate text-neutral-400' }, metaOf(pc, report))
        : [span({ class: 'ui-section-meta truncate text-neutral-400' }, metaOf(pc, report)), silence(failed)],
    ),
    div({ class: 'flex min-w-0 flex-col gap-3' }, tiles(report), chart(report.bars.values), usageTable(kit, report, { open, where })),
  )

const statusRow = (...children: Parameters<typeof div>[1][]) =>
  div({ class: 'ui-tile flex items-center gap-3 bg-neutral-950 px-4 py-3 text-sm text-neutral-400' }, ...children)

export const failedRow = (kit: Kit, pc: PcView, failed: number, retry: () => void) =>
  statusRow(
    span({ class: 'ui-status-dot shrink-0 bg-neutral-100' }),
    span({ class: 'font-semibold text-neutral-200' }, pc.name),
    span({ class: 'ui-metric text-xs text-neutral-400' }, `Not answering since ${clockTime(failed)}`),
    kit.linkButton({ class: 'ml-auto text-xs', onClick: retry }, 'Retry'),
  )

export const offRow = (kit: Kit, pc: PcView) =>
  statusRow(
    span({ class: 'ui-status-dot shrink-0 bg-neutral-600' }),
    span({ class: 'font-semibold text-neutral-400' }, pc.name),
    span({}, [platformName(pc.platform), 'off'].filter(Boolean).join(' · ')),
    pc.seen ? span({ class: 'ui-metric ml-auto flex items-center gap-1.5 text-xs' }, 'last seen', kit.age(pc.seen)) : null,
  )
