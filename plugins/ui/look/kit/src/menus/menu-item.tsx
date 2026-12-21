import { read } from '@sand/reactive'
import { plainButton, rowButton } from '../buttons/button'
import { icon, type IconName } from '../icons/lucide'
import { classes, content, live, type Child, type Props, type Value } from '../live'
import { surfaceFill } from '../surface'

type MenuItem = Props<HTMLButtonElement> & {
  size?: Value<'sm' | 'md'>
  tone?: 'danger'
  icon?: IconName
  reserveIcon?: boolean
  active?: Value<boolean>
}

export const choiceCheck = (on: Value<boolean>) => live(() => read(on) && <span className="inline-flex shrink-0 text-neutral-100">{icon('check')}</span>)
const fill = surfaceFill('group')
export const menuItem = ({ size, tone, active = false, icon: glyph, reserveIcon, class: extra, ...props }: MenuItem, ...children: Child[]) =>
  rowButton(
    {
      role: 'menuitem',
      ...props,
      class: [
        'ui-control gap-3 text-sm ring-inset transition-colors',
        () => (!size ? 'min-h-8 px-2 touch:min-h-12 touch:px-3' : read(size) === 'sm' ? 'min-h-8 px-2' : 'min-h-12 px-3'),
        tone === 'danger' ? 'text-danger-400' : 'text-neutral-100',
        fill.hover,
        fill.marked,
        fill.opened,
        () => read(active) && fill.on,
        extra,
      ],
    },
    (glyph || reserveIcon) && <span aria-hidden="true" className="inline-flex w-4 shrink-0 justify-center text-neutral-400">{glyph && icon(glyph)}</span>,
    ...children,
  )

export const choiceItem = ({ selected, ...props }: MenuItem & { selected: Value<boolean> }, ...children: Child[]) =>
  menuItem({ role: 'menuitemradio', 'aria-checked': selected, ...props }, ...children, choiceCheck(selected))

export const pickerButton = ({ lead, field, class: extra, ...props }: Props<HTMLButtonElement> & { lead?: Child; field?: boolean }, ...label: Child[]) =>
  plainButton(
    {
      ...props,
      class: [
        'ui-control inline-flex h-8 max-w-full min-w-0 items-center gap-2 px-2 text-sm text-neutral-100 transition-all duration-100 hover:bg-neutral-800 aria-expanded:bg-neutral-800',
        field && 'min-w-40 bg-neutral-800 hover:bg-neutral-700',
        extra,
      ],
    },
    lead && <span className="inline-flex shrink-0 text-neutral-400">{content(lead)}</span>,
    <span className={classes('min-w-0 truncate text-left', field && 'flex-1')}>{content(label)}</span>,
    <span className="inline-flex shrink-0 text-neutral-500">{icon('down', 'xs')}</span>,
  )

export const menuSeparator = () => <div role="separator" className="h-2" />
