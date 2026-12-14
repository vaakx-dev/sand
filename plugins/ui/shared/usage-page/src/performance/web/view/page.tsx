import { View } from '@tamagui/core'
import type { Kit } from '@sand/ui-kit/contract'
import { derive, useSignal } from '@sand/reactive'
import { useState, useEffect } from 'react'
import { Control } from '../../../integrations/root'
import { ranges } from '../../contract'
import type { Model } from '../model'
import { failedRow, offRow, pcCard } from './pc'

const rangeChoice = (kit: Kit, model: Model) =>
  kit.segmented(
    ranges.map(range => ({ value: range, label: range })),
    () => model.range.get(),
    range => model.choose(range),
    { label: 'Time shown' },
  )

interface Props {
  kit: Kit
  model: Model
}
function Machines({ kit, model }: Props) {
  const [seen] = useState(() => derive(model.seen))
  useEffect(() => () => seen.dispose(), [seen])
  const { pcs: all, heard: reports } = useSignal(seen)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const toggle = (key: string) => setOpen(keys => (keys.has(key) ? new Set([...keys].filter(found => found !== key)) : new Set([...keys, key])))
  const cards = all.flatMap(pc => {
    const heard = reports.get(pc.id)
    return pc.online && heard?.report ? [pcCard(kit, pc, heard.report, heard.failed, { open, toggle, where: place => model.where(place, pc.id) })] : []
  })
  const failed = all.flatMap(pc => {
    const heard = reports.get(pc.id)
    return pc.online && !heard?.report && heard?.failed !== undefined ? [failedRow(kit, pc, heard.failed, () => model.retry(pc.id))] : []
  })
  const waiting = all.some(pc => pc.online && !reports.get(pc.id))
  const off = all.filter(pc => !pc.online).map(pc => offRow(kit, pc))

  return (
    <View flexDirection="column" gap="$5">
      {!!cards.length && <div className={'grid grid-cols-1 items-start gap-5 ' + (cards.length > 1 ? 'lg:grid-cols-2' : '')}>{cards}</div>}
      {!!failed.length && <div className="flex flex-col gap-2">{failed}</div>}
      {waiting && !cards.length && !failed.length && <Control build={() => kit.loadingState()} />}
      {!!off.length && <div className="flex flex-col gap-2">{off}</div>}
    </View>
  )
}
export function PerformancePage({ kit, model }: Props) {
  useEffect(() => model.open(), [model])
  return (
    <div className="min-h-0 flex-1 overflow-auto overscroll-contain bg-neutral-900">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pt-4 pb-12 sm:px-6">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Control
              build={() =>
                kit.toggleSwitch({
                  on: () => model.guard() === true,
                  disabled: () => model.guard() === undefined,
                  'aria-label': 'Memory guard',
                  onClick: () => void model.setGuard(!model.guard()),
                })
              }
            />
            <div className="flex min-w-0 flex-col text-sm">
              <span className="font-medium text-neutral-100">Memory guard</span>
              <p className="text-sm text-neutral-400">When a PC runs very low on memory, sand stops the chat using the most</p>
            </div>
          </div>
          <Control build={() => rangeChoice(kit, model)} />
        </div>
        <Machines kit={kit} model={model} />
      </div>
    </div>
  )
}
