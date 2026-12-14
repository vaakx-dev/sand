import { wire } from '@sand/devices-contract'
import { markdown } from '@sand/markdown/contract'
import { settings } from '@sand/settings/contract'
import { kit } from '@sand/ui-kit/contract'
import { shellChange } from '@sand/ui-shell/contract'
import { preparePluginViews } from '@sand/web-client/web/contract'
import { definePlugin } from 'drydock'
import { featureState } from '../contract'
import { addonPages } from './addon/pages'
import { CORE, emptyHome } from './empty'
import { availableItem, coreItem, sourcesItem } from './items'
import { featureStore } from './store'

const loadAddons = () => import('./page')

export default definePlugin({
  name: 'features-web',
  description: "The Add-ons settings page, where add-ons are browsed, installed, updated and removed and features turned on, each add-on's own page, and the home screen while no feature fills it",
  inject: { wire, kit },
  apply(ctx) {
    const store = featureStore(ctx)
    ctx.kit.style(ctx, '[data-feature-child]::after { content: ""; order: -1; flex: none }')
    let release: (() => void) | undefined
    ctx.effect(() => () => release?.())
    ctx.on(shellChange, (_, route) => {
      if (route.kind !== 'settings') {
        release?.()
        release = undefined
        return
      }
      release ??= preparePluginViews(error => ctx.report(error))
      if (!route.id) void loadAddons().catch(error => ctx.report(error))
    })
    ctx.provide(featureState, { on: id => store.feature(id)?.on })
    ctx.watch(settings, found => {
      if (!found) return
      const addons = addonPages(found, { kit: ctx.kit, store, markdown: () => ctx.get(markdown) })
      const links = { ...addons, core: () => found.open(CORE) }
      const core = found.page({ id: CORE, label: 'Core features', parent: 'features', group: 'app', body: () => import('./core').then(({ corePage }) => () => corePage(ctx.kit, store)) })
      const list = found.page({
        id: 'features',
        label: 'Add-ons',
        icon: 'sliders',
        group: 'app',
        order: 15,
        items: [availableItem, sourcesItem, coreItem],
        body: () => loadAddons().then(({ featuresPage }) => () => featuresPage(ctx.kit, store, links)),
      })
      return () => {
        addons.dispose()
        void core()
        void list()
      }
    })
    emptyHome(ctx, ctx.kit, store)
  },
})
