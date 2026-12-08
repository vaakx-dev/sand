import type { SettingsGroup, SettingsPage } from './contract'
import { onIntent } from '@sand/reactive'
import type { Kit } from '@sand/ui-kit/contract'
import { derive, div, dynamicChild, h2, keys, list, nav, show, sig, span, type Child, type Derive, type Sig } from '@vaakx-dev/vrui'
import { groupOf, groups, type Found, type PageStore } from './pages'

export interface ListParts {
  store: PageStore
  current(): string | undefined
  choose(id: string, item?: string): void
  prefetch(page: SettingsPage): void
  phone: boolean
  scroll?: { read(): number; save(top: number): void }
}

export const listLabel = 'Settings pages'

const label = (text: Child) => span({ class: 'min-w-0 flex-1 truncate text-left' }, text)

const iconLook = 'inline-flex shrink-0 text-neutral-500 group-hover:text-neutral-100 group-aria-current:text-neutral-100'

const pageButton = (kit: Kit, page: Sig<SettingsPage>, { store, current, choose, prefetch, phone }: ListParts) => {
  const active = () => {
    const shown = current()
    return shown === page.get().id || store.pages.get().some(other => other.id === shown && other.parent === page.get().id)
  }
  if (phone) {
    return kit.listRow({
      surface: 'group',
      lead: kit.icon(page.get().icon ?? 'gear', 'md'),
      title: page.map(value => value.label),
      meta: () => page.get().summary?.() ?? '',
      trail: show(
        () => page.get().dot?.() ?? false,
        () => kit.dot('accent'),
      ),
      opens: true,
      class: 'ui-settings-row rounded-none',
      onClick: () => choose(page.get().id),
      ...onIntent(() => prefetch(page.get())),
    })
  }
  return kit.navButton(
    {
      active,
      'aria-current': () => (active() ? 'page' : 'false'),
      size: 'md',
      class: 'ui-row group w-full shrink-0 px-2',
      onClick: () => choose(page.get().id),
      ...onIntent(() => prefetch(page.get())),
    },
    span({ class: iconLook }, kit.icon(page.get().icon ?? 'gear')),
    label(page.map(value => value.label)),
    show(
      () => page.get().dot?.() ?? false,
      () => kit.dot('accent'),
    ),
  )
}

const groupView = (kit: Kit, title: string | undefined, pages: Sig<SettingsPage[]>, parts: ListParts, index: number) =>
  show(
    () => pages.get().length > 0,
    () =>
      parts.phone
        ? kit.pageSection(
            { title: title ?? 'General' },
            list(pages, page => page.id, page => pageButton(kit, page, parts), div({ class: 'contents' })),
          )
        : div(
            { class: 'flex flex-col' },
            index > 0 ? div({ class: 'ui-rail-divider', role: 'separator' }) : null,
            title ? h2({ class: 'ui-section-head px-2 pt-1 pb-1 text-neutral-400' }, title) : null,
            list(pages, page => page.id, page => pageButton(kit, page, parts), div({ class: 'flex flex-col gap-px' })),
          ),
  )

const groupedView = (kit: Kit, parts: ListParts) => {
  const top = derive(() => parts.store.pages.get().filter(page => !page.parent))
  const inGroup = (id: SettingsGroup) => derive(() => top.get().filter(page => groupOf(page) === id))
  return div(
    { class: ['flex flex-col', parts.phone && 'gap-5 pt-2 pb-4'] },
    ...groups.map((group, index) => groupView(kit, group.label, inGroup(group.id), parts, index)),
  )
}

const resultButton = (kit: Kit, found: Sig<Found>, { choose, prefetch, phone }: ListParts, clear: () => void) =>
  kit.navButton(
    {
      size: phone ? 'lg' : 'md',
      class: 'ui-row group h-auto w-full shrink-0 px-2 py-1.5',
      onClick: () => {
        clear()
        choose(found.get().page.id, found.get().item)
      },
      ...onIntent(() => prefetch(found.get().page)),
    },
    span({ class: iconLook }, kit.icon(found.get().page.icon ?? 'gear')),
    div(
      { class: 'flex min-w-0 flex-1 flex-col text-left' },
      span({ class: 'min-w-0 truncate' }, found.map(value => value.label)),
      show(
        () => Boolean(found.get().place),
        () => kit.metaLine(found.map(value => value.place ?? '')),
      ),
    ),
  )

const resultsView = (kit: Kit, results: Derive<Found[]>, parts: ListParts, clear: () => void) =>
  div(
    { class: 'flex flex-col pt-2' },
    list(results, found => found.key, found => resultButton(kit, found, parts, clear), div({ class: 'flex flex-col gap-px' })),
    show(
      () => !results.get().length,
      () => div({ class: 'px-2' }, kit.emptyState({ text: 'No matching settings. Try a shorter or different word, like "theme" or "notifications".' })),
    ),
  )

export const listView = (kit: Kit, parts: ListParts) => {
  const { store, choose } = parts
  const query = sig('')
  const clear = () => query.set('')
  const searching = derive(() => query.get().trim().length > 0)
  const found = derive(() => (searching.get() ? store.search(query.get()) : []))
  const open = (entry: Found | undefined) => {
    if (!entry) return
    clear()
    choose(entry.page.id, entry.item)
  }
  return nav(
    { 'aria-label': listLabel, class: ['flex min-h-0 flex-1 flex-col', parts.phone && 'px-4'] },
    div(
      { class: 'flex shrink-0 py-2' },
      kit.searchField({
        placeholder: 'Search settings',
        'aria-label': 'Search settings',
        bindValue: query,
        onKeyDown: keys({
          Escape: clear,
          Enter: () => open(found.get()[0]),
        }),
      }),
    ),
    div(
      {
        class: 'flex min-h-0 flex-1 flex-col overflow-auto pb-2',
        ...(parts.scroll && {
          onMount: node => {
            node.scrollTop = parts.scroll!.read()
          },
          onScroll: event => {
            const target = event.currentTarget as HTMLElement
            parts.scroll!.save(target.scrollTop)
          },
        }),
      },
      dynamicChild(searching, shown => (shown ? resultsView(kit, found, parts, clear) : groupedView(kit, parts))),
    ),
  )
}
