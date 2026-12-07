import type { ContextMenu, Kit } from '@sand/ui-kit/contract'
import { derive, div, dynamicChild, h2, keys, list, show, untrack } from '@vaakx-dev/vrui'
import { cardView, reviewView } from './card'
import type { PageModel } from './model'
import { rowView } from './row'

const typedIn = (event: KeyboardEvent) => (event.target instanceof HTMLInputElement ? event.target.value : '')

const pressesButton = (event: KeyboardEvent) => event.target instanceof HTMLButtonElement && (event.key === 'Enter' || event.key === ' ')

const caretAtEnd = (event: KeyboardEvent) =>
  !(event.target instanceof HTMLInputElement) || event.target.selectionStart === event.target.value.length

const opensActions = (event: KeyboardEvent, model: PageModel) =>
  event.key === 'ArrowRight' && !event.shiftKey && caretAtEnd(event) && model.openActions()

export const pageKeys = (model: PageModel) => {
  const { box, nav, nested, enter } = model
  const listMap = { ...box.keyMap, Enter: enter }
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

const failureLine = ({ errorState }: Kit, model: PageModel, onReview: boolean) =>
  show(
    derive(() => Boolean(model.failure.get()) && Boolean(model.page.review) === onReview),
    () => errorState({ surface: 'raised', text: () => model.failure.get() }),
  )

const results = (kit: Kit, model: PageModel, menu: ContextMenu) =>
  list(
    model.rows,
    entry => entry.key,
    entry => {
      const first = untrack(() => entry.get())
      if ('group' in first) return h2({ class: 'ui-section-head px-2 pt-4 pb-2 text-neutral-400 first:pt-2' }, first.group)
      const position = entry.map(current => ('position' in current ? current.position : -1))
      return rowView(kit, first.item, position, model, menu)
    },
    div({ class: 'flex flex-col' }),
  )

export const pageBody = (kit: Kit, model: PageModel) => {
  const menu = kit.contextMenu()
  const { page } = model
  return div(
    {
      tabIndex: -1,
      class: 'flex min-h-0 flex-col outline-none',
      onKeyDown: pageKeys(model),
      onMount: node => {
        if (page.review) node.focus()
      },
    },
    failureLine(kit, model, false),
    dynamicChild(model.card, found => (found ? cardView(kit, found) : null)),
    page.review ? reviewView(kit, page.review, model.busy, model.progress, () => void model.confirm()) : null,
    failureLine(kit, model, true),
    results(kit, model, menu),
    menu.view(),
    show(model.empty.map(Boolean), () => div({ class: 'px-2' }, kit.emptyState({ text: () => model.empty.get() }))),
  )
}
