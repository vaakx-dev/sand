import type { Kit } from '@sand/ui-kit/contract'
import type { Route, Screen, Shell } from '@sand/ui-shell/contract'
import { derive, div, dynamicChild } from '@vaakx-dev/vrui'
import { listView } from './list'
import type { PageLoads } from './load'
import { pageView } from './page'
import type { PageStore } from './pages'

export interface ScreenParts {
  store: PageStore
  loads: PageLoads
  shell: Shell
  choose(id: string, item?: string): void
}

let indexScrollTop = 0

const indexScroll = {
  read: () => indexScrollTop,
  save: (top: number) => {
    indexScrollTop = top
  },
}

export const settingsScreen = (kit: Kit, { store, loads, shell, choose }: ScreenParts, route: () => Route): Screen => {
  const { kind, id } = route()
  const phone = derive(() => shell.state() === 'phone')
  const page = derive(() => store.shown(id, phone.get()))
  const parent = derive(() => store.pages.get().find(candidate => candidate.id === page.get()?.parent))
  const current = () => page.get()?.id
  const list = (onPhone: boolean) =>
    listView(kit, { store, current, choose, prefetch: loads.prefetch, phone: onPhone, ...(onPhone && { scroll: indexScroll }) })
  return {
    head: () => () => page.get()?.label ?? 'Settings',
    ready: () => loads.ready(page.get()),
    back: () => {
      const found = parent.get()
      return found && { kind, id: found.id }
    },
    nav: { label: 'Settings', render: () => list(false) },
    main: () =>
      div(
        { class: 'flex min-h-0 min-w-0 flex-1 bg-neutral-900' },
        dynamicChild(phone, onPhone => (onPhone && !id ? list(true) : pageView(kit, { store, loads, page }))),
      ),
  }
}
