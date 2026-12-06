import { registry } from '@sand/reactive'
import { byOrder } from '@sand/util'
import type { ComposerSlot, ComposerView, SlotView } from '../contract'
import { derive, div, list } from '@vaakx-dev/vrui'

interface Entry {
  id: number
  where: ComposerSlot
  view: SlotView
  order: number
}

let next = 0

export const createSlots = (shared?: { entries: { get(): Entry[] } }) => {
  const own = registry<Entry>()
  const entries = derive(() => [...own.items.get(), ...(shared?.entries.get() ?? [])])

  const add = (where: ComposerSlot, view: SlotView, order = 0) => own.add({ id: ++next, where, view, order })

  const empty = (where: ComposerSlot) => entries.map(all => !all.some(entry => entry.where === where))

  const host = (where: ComposerSlot, className: string, here: ComposerView, wrap = (node: HTMLElement) => node) =>
    list(
      entries.map(all => all.filter(entry => entry.where === where).sort(byOrder)),
      entry => entry.id,
      entry => wrap(entry.get().view(here)),
      div({ class: className, hidden: empty(where) }),
    )

  return { add, host, empty, entries }
}

export type Slots = ReturnType<typeof createSlots>
