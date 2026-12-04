import type { Lazy, LazyValues } from '@sand/reactive'
import { dynamicChild } from '@vaakx-dev/vrui'
import type { SettingsPage, SettingsBody } from './contract'
import type { PageStore } from './pages'

export const pageLoads = (bodies: LazyValues<SettingsBody>, store: PageStore) => {
  const loadsOf = (page: SettingsPage) => [...(page.body ? [page.body] : []), ...store.sectionsOf(page.id).map(section => section.body)]
  return {
    show: (load: Lazy<SettingsBody>) => dynamicChild(() => bodies.value(load), body => body?.() ?? null),
    prefetch(page: SettingsPage | undefined) {
      if (page) loadsOf(page).forEach(bodies.prefetch)
    },
    ready: (page: SettingsPage | undefined) => !page || loadsOf(page).every(bodies.settled),
  }
}

export type PageLoads = ReturnType<typeof pageLoads>
