import type { Kit } from '@sand/ui-kit/contract'
import { slot, Watch } from '@sand/web-client/web/contract'
import { derive } from '@sand/reactive'
import type { PlusEntry } from '../contract'
import type { Plus } from './entries'

const resetTitle = 'Back to the usual place'

export const awayChip = (kit: Kit, { entries }: Plus) => {
  const { icon, metaLine, plainButton, pressOpens } = kit
  const away = derive(() => entries.get().filter(entry => entry.unusual()))

  const part = (entry: PlusEntry, index: number) => [
    index ? metaLine('·') : null,
    plainButton(
      {
        ...pressOpens(
          () => entry.open.get(),
          () => entry.open.update(open => !open),
        ),
        title: entry.label,
        class: 'ui-pill flex min-w-0 items-center gap-1 hover:text-neutral-100',
      },
      icon(entry.icon(), 'xs'),
      metaLine(() => entry.unusual() ?? ''),
    ),
  ]

  const reset = () => away.get().forEach(entry => entry.reset())

  const chip = (list: PlusEntry[]) => (
    <span className="flex h-6 min-w-0 items-center gap-1 text-neutral-500">
      {slot(list.flatMap(part))}
      {slot(plainButton({ title: resetTitle, 'aria-label': resetTitle, class: 'ui-pill inline-flex shrink-0 p-px hover:text-neutral-100', onClick: reset }, icon('x', 'xs')))}
    </span>
  )

  return <Watch source={away}>{list => (list.length ? chip(list) : null)}</Watch>
}
