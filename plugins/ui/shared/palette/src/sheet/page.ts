import type { ContextMenu, Kit } from '@sand/ui-kit/contract'
import { div, keys, list, show, untrack } from '@vaakx-dev/vrui'
import type { PageModel } from './model'
import { rowView } from './row'

const typedIn = (event: KeyboardEvent) => (event.target instanceof HTMLInputElement ? event.target.value : '')

const pressesButton = (event: KeyboardEvent) => event.target instanceof HTMLButtonElement && (event.key === 'Enter' || event.key === ' ')

const caretAtEnd = (event: KeyboardEvent) =>
  !(event.target instanceof HTMLInputElement) || event.target.selectionStart === event.target.value.length

const opensActions = (event: KeyboardEvent, model: PageModel) =>
  event.key === 'ArrowRight' && !event.shiftKey && caretAtEnd(event) && model.openActions()

export const pageKeys = (model: PageModel) => {
  const { box, nav, nested } = model
  const listMap = { ...box.keyMap, Enter: () => void box.pick() }
  const listKeys = keys(listMap, { stop: true })
  const backKeys = keys({ ...listMap, Backspace: () => nav.back() }, { stop: true })
  return (event: KeyboardEvent) => {
    if (event.isComposing || pressesButton(event)) return
    if (opensActions(event, model)) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    const handle = nested && !typedIn(event) ? backKeys : listKeys
    handle(event)
  }
}

const results = (kit: Kit, model: PageModel, menu: ContextMenu) =>
  list(
    model.rows,
    entry => entry.key,
    entry => {
      const first = untrack(() => entry.get())
      if ('group' in first) return kit.sectionHeading(first.group)
      const position = entry.map(current => ('position' in current ? current.position : -1))
      return rowView(kit, first.item, position, model, menu)
    },
    div({ class: 'flex flex-col' }),
  )

export const pageBody = (kit: Kit, model: PageModel) => {
  const menu = kit.contextMenu()
  return div(
    { tabIndex: -1, class: 'flex min-h-0 flex-col outline-none', onKeyDown: pageKeys(model) },
    results(kit, model, menu),
    menu.view(),
    show(model.empty.map(Boolean), () => div({ class: 'px-2' }, kit.emptyState({ text: () => model.empty.get() }))),
  )
}
