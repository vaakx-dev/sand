import type { ReactElement } from 'react'
import { settings } from '@sand/settings/contract'
import { definePlugin } from 'drydock'
import { inject } from './context'
import { catalogItem, sharingItem } from './items'
import { page } from './shown'

export default definePlugin({
  name: 'plugins',
  description: 'Plugins settings page: every built-in and user plugin, load errors, customised copies, past versions and plugin changes from your other PCs',
  inject,
  apply(ctx) {
    let loaded: Promise<() => ReactElement> | undefined
    const body = () => (loaded ??= import('./page').then(({ openPluginsPage }) => openPluginsPage(ctx)))
    ctx.watch(settings, found =>
      found?.page({
        id: page,
        label: 'Plugins',
        icon: 'puzzle',
        group: 'app',
        order: 45,
        items: [catalogItem, sharingItem],
        body,
      }),
    )
  },
})
