import { kit } from '@sand/ui-kit/contract'
import type { ReactElement } from 'react'
import { wire } from '@sand/devices-contract'
import { settings } from '@sand/settings/contract'
import { definePlugin } from 'drydock'

const ITEMS = [{ id: 'connect', label: 'Connect an account', keywords: ['calendar', 'Google', 'Outlook', 'iCloud', 'CalDAV', 'sign in'] }]

export default definePlugin({
  name: 'connections-web',
  description: 'Connections page in settings: connect and disconnect accounts at other services, like calendars',
  inject: { wire, kit },
  apply(ctx) {
    let loaded: Promise<() => ReactElement> | undefined
    const body = () => (loaded ??= import('./page').then(({ openConnectionsPage }) => openConnectionsPage(ctx)))
    ctx.watch(settings, found => found?.page({ id: 'connections', label: 'Connections', icon: 'link', group: 'accounts', order: 28, items: ITEMS, body }))
  },
})
