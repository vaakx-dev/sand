import type { Kit } from '@sand/ui-kit/contract'
import { colorVar, derive, div, dynamicChild, effect, h1, onRaf, untrack, type Derive } from '@vaakx-dev/vrui'
import { settingAttribute, type SettingsPage } from './contract'
import { whenFound } from './integrations/appear'
import type { PageLoads } from './load'
import type { PageStore } from './pages'

export interface PageParts {
  store: PageStore
  loads: PageLoads
  page: Derive<SettingsPage | undefined>
}

const waitMs = 3000

const flashMs = 1600

const flashColor = `color-mix(in srgb, ${colorVar('neutral', 100)} 12%, transparent)`

const flash = (row: Element) => {
  row.scrollIntoView({ block: 'center', behavior: 'smooth' })
  row.animate(
    [
      { backgroundColor: flashColor, boxShadow: `0 0 0 6px ${flashColor}`, borderRadius: '8px' },
      { backgroundColor: 'transparent', boxShadow: '0 0 0 6px transparent', borderRadius: '8px' },
    ],
    { duration: flashMs, easing: 'ease-out' },
  )
}

const reveal = (root: HTMLElement, item: string) => whenFound(root, `[${settingAttribute}="${CSS.escape(item)}"]`, flash, waitMs)

export const pageView = (kit: Kit, { store, loads, page }: PageParts) => {
  const sections = (shown: SettingsPage, above: boolean) =>
    dynamicChild(
      derive(() => store.sectionsOf(shown.id).filter(section => (section.order ?? 0) < 0 === above)),
      found => div({ class: 'contents' }, ...found.map(section => loads.show(section.body))),
    )
  const content = (shown: SettingsPage | undefined) =>
    shown
      ? kit.pageBody({}, h1({ class: 'ui-page-h1 hidden sm:block' }, shown.label), sections(shown, true), loads.show(shown.body), sections(shown, false))
      : kit.pageBody({})
  const root = div({ 'data-part': 'settings', class: 'flex min-h-0 min-w-0 flex-1 flex-col bg-neutral-900' }, dynamicChild(page, content))
  effect(() => {
    const shown = page.get()
    if (!loads.ready(shown)) return
    const wanted = store.target.get()
    if (!wanted || wanted.page !== shown?.id) return
    untrack(() => store.target.set(undefined))
    onRaf(() => reveal(root, wanted.item), root)
  })
  return root
}
