import { DeviceRow, DeviceSection } from '@sand/device-screen/web'
import type { RouteEntry } from '@sand/devices-contract'
import { useSignal } from '@sand/reactive'
import { Button, Icon, Switch } from '@sand/ui'
import { GripVertical, RefreshCw } from 'lucide'
import { useState } from 'react'
import { Empty, Mark } from '../../shared/parts'
import { routeWords } from '../../status/words'
import type { Ui } from '../../ui'
import { moveIndex, routeDrag } from './drag'
import { rowMark } from './integrations/rows'
import { detailOf, routeIcons } from './row'

export function Routes({ ui, pc }: { ui: Ui; pc: string }) {
  useSignal(ui.data.changes.version)
  const diagnosis = ui.ctx.pcs.diagnosis(pc)
  const ordered = () => [...(ui.ctx.pcs.diagnosis(pc)?.routes ?? [])].sort((a, b) => a.rank - b.rank)
  const entries = ordered()
  const save = (next: RouteEntry[]) =>
    ui.ctx.pcs.setRoutePrefs(pc, {
      order: next.map(entry => entry.route.key),
      disabled: next.filter(entry => entry.blocked === 'disabled').map(entry => entry.route.key),
    })
  const [drag] = useState(() => routeDrag((from, drop) => save(moveIndex(ordered(), from, drop))))
  const dragging = useSignal(drag.dragging)
  const marker = (at: number) =>
    dragging && dragging.drop === at && at !== dragging.from && at !== dragging.from + 1 ? <div className="h-1 rounded-full bg-accent-500" /> : null
  const test = (
    <Button size="sm" variant="ghost" icon={<Icon node={RefreshCw} size={14} />} onClick={() => ui.ctx.pcs.retry(pc)}>
      Test again
    </Button>
  )
  return (
    <DeviceSection title="Ways to connect" detail="sand tries these from the top and uses the first that answers. Drag to change the order." action={test}>
      <div className="contents" ref={drag.bind}>
        {entries.map((entry, index) => {
          const words = routeWords(entry.route, ui.data.nameOf)
          const disabled = entry.blocked === 'disabled'
          const grip = (
            <span className="flex items-center gap-3 text-neutral-400">
              <button
                type="button"
                title="Drag to change the order"
                aria-label={`Move ${words}. Use the arrow keys.`}
                className="-ml-2 inline-flex cursor-grab touch-none rounded-md text-neutral-500 hover:text-neutral-100"
                onPointerDown={event => drag.press(index, event)}
                onKeyDown={event => {
                  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
                  event.preventDefault()
                  const drop = index + (event.key === 'ArrowDown' ? 2 : -1)
                  if (drop >= 0 && drop <= entries.length) save(moveIndex(entries, index, drop))
                }}
              >
                <Icon node={GripVertical} />
              </button>
              <Mark name={routeIcons[entry.route.kind]} />
            </span>
          )
          return (
            <div key={entry.route.key} {...{ [rowMark]: '' }} className={dragging?.from === index ? 'opacity-50' : ''}>
              {marker(index)}
              <DeviceRow lead={grip} title={<span className={disabled ? 'opacity-50' : ''}>{words}</span>} detail={detailOf(entry, diagnosis)} toggle>
                <Switch
                  label={`Use ${words}`}
                  checked={!disabled}
                  onCheckedChange={on => save(entries.map(item => (item === entry ? { ...item, blocked: on ? undefined : 'disabled' } : item)))}
                />
              </DeviceRow>
            </div>
          )
        })}
      </div>
      {marker(entries.length)}
      {!entries.length && <Empty>sand doesn’t know any way to reach this PC yet.</Empty>}
    </DeviceSection>
  )
}
