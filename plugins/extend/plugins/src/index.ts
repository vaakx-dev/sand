import { settings } from '@sand/settings/contract'
import { definePlugin } from 'drydock'
import { inject } from './context'
import { versionsSource } from './history/source'
import { catalogItem, sharingItem } from './items'
import { reportSource } from './library/report'
import { librarySource } from './library/source'
import { page } from './shown'
import { syncSource } from './sync/source'

export default definePlugin({
  name: 'plugins',
  description: 'Plugins settings page: every built-in and user plugin, load errors, customised copies, past versions and plugin changes from your other PCs',
  inject,
  apply(ctx) {
    const sources = { sync: syncSource(ctx), library: librarySource(ctx), versions: versionsSource(ctx), report: reportSource(ctx) }
    ctx.watch(settings, found =>
      found?.page({
        id: page,
        label: 'Plugins',
        icon: 'puzzle',
        group: 'app',
        order: 45,
        items: [catalogItem, sharingItem],
        body: () => import('./page').then(({ pluginsPage }) => () => pluginsPage(ctx.kit, sources)),
      }),
    )
  },
})
