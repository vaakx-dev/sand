import type { Kit } from '@sand/ui-kit/contract'
import { reactView, Watch, slot } from '@sand/web-client/web/contract'
import { derive } from '@sand/reactive'
import { awayChip } from './away'
import type { Plus } from './entries'
import { plusMenu, type Picking } from './menu'

const openPanel = (kit: Kit, { entries }: Plus) => {
  const shown = derive(() => entries.get().find(entry => entry.open.get()))
  return <Watch source={shown}>{entry => (entry ? kit.chipPopover(() => entry.open.set(false), { class: 'left-0' }, reactView(<>{slot(entry.panel())}</>)) : null)}</Watch>
}

export const plusView = (kit: Kit, plus: Plus, picking: Picking) => (
  <span className="relative flex min-w-0 shrink items-center gap-1">
    {slot(plusMenu(kit, plus, picking))}
    {slot(awayChip(kit, plus))}
    {slot(openPanel(kit, plus))}
  </span>
)
