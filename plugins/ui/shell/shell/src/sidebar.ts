import { derive, div, dynamicChild, effect, nav, sig, type Child, type Derive, type Props } from '@vaakx-dev/vrui'
import { whenSettled } from '@sand/reactive'
import { drawerLook, drawerStyle } from './drawer'
import type { Model } from './model'
import { brand, footRow, groupList, navList, quietNavList } from './rows'
import type { Built, Nav } from './screens'
import { syncBarSurface } from './viewport'

const scroller = ({ class: extra, ...props }: Props<HTMLDivElement>, ...children: Child[]) =>
  div({ ...props, class: ['flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2', extra] }, ...children)

const appList = (model: Model, screenNav: Derive<Nav | undefined>) => {
  const menu = model.kit.contextMenu()
  return div(
    { class: () => (screenNav.get() ? 'hidden' : 'flex min-h-0 flex-1 flex-col') },
    brand(model, false),
    navList(model, false),
    div(
      { class: 'relative flex min-h-0 flex-1 flex-col' },
      scroller({ class: '-mx-2' }, groupList(model, menu, { phone: false })),
    ),
    quietNavList(model, false),
    footRow(model, false),
    menu.view(),
  )
}

const screenList = (model: Model, { label, body }: Nav) => {
  const { backButton, sheetTitle } = model.kit
  return div(
    { class: 'flex min-h-0 flex-1 flex-col' },
    div({ class: '-mt-2 flex h-12 shrink-0 items-center gap-1' }, backButton({ title: 'Back to chats', onClick: () => model.leaveNav() }), sheetTitle(label)),
    div({ class: 'flex min-h-0 flex-1 flex-col' }, body),
  )
}

const phoneList = (model: Model) => {
  const menu = model.kit.contextMenu()
  return div(
    { class: 'flex min-h-0 flex-1 flex-col' },
    div({ class: 'flex h-12 shrink-0 items-center justify-between px-3' }, brand(model, true), model.kit.closeButton({ title: 'Hide the sidebar', onClick: () => model.setDrawer(false) })),
    scroller(
      { class: 'overscroll-contain px-3', style: { scrollbarWidth: 'none' } },
      navList(model, true),
      groupList(model, menu, { phone: true }),
    ),
    div({ class: 'shrink-0 px-3 pb-1' }, quietNavList(model, true)),
    div({ class: 'shrink-0 px-3 pb-2' }, footRow(model, true)),
    menu.view(),
  )
}

export const phoneSidebar = (model: Model) => {
  const built = sig(false)
  whenSettled(() => built.set(true))
  effect(() => {
    if (model.drawerShown.get()) built.set(true)
  })
  const barsActive = derive(() => model.phone.get() && model.drawerOpen.get() && !model.drawer.moving())
  return nav(
    {
      'aria-label': 'Sidebar',
      'data-part': 'sidebar',
      class: () => ['flex h-full w-full flex-col', model.safeEdges.get(), drawerLook(model)],
      style: drawerStyle(model),
      onMount: node => {
        const stopBars = syncBarSurface(model.systemBars, () => barsActive.get(), node)
        const stopFocus = effect(() => {
          if (model.drawerOpen.get() || model.drawer.moving()) return
          const active = document.activeElement
          if (active instanceof HTMLElement && node.contains(active)) active.blur()
        })
        return () => {
          stopBars?.()
          stopFocus()
        }
      },
    },
    dynamicChild(built, ready => (ready ? phoneList(model) : null)),
  )
}

export const sidebar = (model: Model, screen: Derive<Built | undefined>) => {
  const screenNav = derive(() => screen.get()?.nav)
  return nav(
    {
      'aria-label': 'Sidebar',
      'data-part': 'sidebar',
      class: () => ['ui-rail flex h-full shrink-0 flex-col px-2 py-2', drawerLook(model)],
      style: { width: '18rem', ...drawerStyle(model) },
    },
    appList(model, screenNav),
    dynamicChild(screenNav, shown => (shown ? screenList(model, shown) : null)),
  )
}
