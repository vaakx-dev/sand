import type { Lazy, LazyValues } from '@sand/reactive'
import type { SettingsBody, SettingsPage } from './contract'
import type { PageStore } from './pages'

export const pageLoads = (bodies: LazyValues<SettingsBody>, store: PageStore) => {
  const loadsOf = (page: SettingsPage) => [page.body, ...store.sectionsOf(page.id).map(section => section.body)]
  return {
    value: (load: Lazy<SettingsBody>) => bodies.value(load),
    prefetch(page: SettingsPage | undefined) {
      if (page) loadsOf(page).forEach(bodies.prefetch)
    },
    ready: (page: SettingsPage | undefined) => !page || loadsOf(page).every(bodies.settled),
  }
}

export type PageLoads = ReturnType<typeof pageLoads>
