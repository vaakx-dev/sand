import type { Settings } from '@sand/settings/contract'
import { effect, untrack } from '@vaakx-dev/vrui'
import type { Dispose } from 'drydock'
import type { Addon } from '../../contract'
import type { PageParts } from './page'
import { isExtra } from './related'

const LIST = 'features'

const pageId = (id: string) => `addon:${id}`

const addonPages = (host: Settings, parts: PageParts) => {
  const shown = new Map<string, { label: string; dispose: Dispose }>()
  const add = ({ id, label }: Addon) => {
    const before = shown.get(id)
    if (before?.label === label) return
    const dispose = host.page({ id: pageId(id), label, parent: LIST, group: 'app', body: () => import('./page').then(({ addonPage }) => () => addonPage(parts, id)) })
    shown.set(id, { label, dispose })
    void before?.dispose()
  }
  const drop = (id: string) => {
    if (host.current() === pageId(id)) host.open(LIST)
    void shown.get(id)?.dispose()
    shown.delete(id)
  }
  const sync = (addons: Addon[]) => {
    addons.forEach(add)
    const kept = new Set(addons.map(addon => addon.id))
    for (const id of [...shown.keys()]) if (!kept.has(id)) drop(id)
  }
  const stop = effect(() => {
    const choice = parts.store.choice.get()
    const addons = choice ? choice.addons.filter(addon => !isExtra(choice, addon)) : []
    untrack(() => sync(addons))
  })
  return {
    open: (id: string) => host.open(pageId(id)),
    dispose() {
      stop()
      for (const { dispose } of shown.values()) void dispose()
      shown.clear()
    },
  }
}

export { addonPages }
