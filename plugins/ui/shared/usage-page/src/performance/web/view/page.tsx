import type { Kit } from '@sand/ui-kit/contract'
import { useSignal } from '@sand/reactive'
import { ranges } from '../../contract'
import type { Model } from '../model'
import { offRow, PcCard } from './pc'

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
  const all = useSignal(model.machines)
  const online = all.filter(pc => pc.online)
  const off = all.filter(pc => !pc.online)
  return (
    <div className="flex flex-col gap-5">
      <div className={'grid grid-cols-1 items-start gap-5 ' + (online.length > 1 ? 'lg:grid-cols-2' : '')}>
        {online.map(pc => (
          <PcCard key={pc.id} kit={kit} model={model} pc={pc} />
        ))}
      </div>
      {!!off.length && <div className="flex flex-col gap-2">{off.map(pc => offRow(kit, pc))}</div>}
    </div>
  )
}

export function PerformancePage({ kit, model }: Props) {
  const guardError = useSignal(model.guardError)
  return (
    <div className="min-h-0 flex-1 overflow-auto overscroll-contain bg-neutral-900">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 pt-4 pb-12 sm:gap-6 sm:px-6">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {kit.toggleSwitch({
              on: () => model.guard() === true,
              disabled: () => model.guard() === undefined || model.choosing.get() !== undefined,
              'aria-label': 'Memory guard',
              onClick: () => void model.setGuard(!model.guard()),
            })}
            <div className="flex min-w-0 flex-col text-sm">
              <span className="font-medium text-neutral-100">Memory guard</span>
              <p className="hidden text-sm text-neutral-400 sm:block">When a PC runs very low on memory, sand stops the chat using the most</p>
            </div>
          </div>
          {rangeChoice(kit, model)}
        </div>
        {guardError && (
          <p role="alert" className="text-sm text-neutral-300">
            {guardError}
          </p>
        )}
        <Machines kit={kit} model={model} />
      </div>
    </div>
  )
}
