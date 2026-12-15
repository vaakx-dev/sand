import { androidApp, pcs, wire } from '@sand/devices-contract'
import { lazySheetSlot } from '@sand/ui-shell/contract'
import { settings } from '@sand/settings/contract'
import { kit } from '@sand/ui-kit/contract'
import { derive, owned } from '@sand/reactive'
import { definePlugin } from 'drydock'
import { createAppUpdate } from './app/update'
import { createFleet } from './fleet/model'
import { appItem, channelItem, latestItem, pcsItem } from './page/items'

const loadSheet = () => import('./sheet/view')

const loadPage = () => import('./page')

export default definePlugin({
  name: 'update-banner',
  description: 'Marks Settings with a dot when a newer sand is ready and updates all your PCs to it when you click Update',
  inject: { wire, pcs, kit },
  apply(ctx) {
    const fleet = owned(ctx, () => createFleet(ctx))
    const sheet = lazySheetSlot(ctx, loadSheet)
    const open = () => sheet.open(({ updateSheet }) => updateSheet(ctx.kit, fleet, sheet.close))
    const installed = ctx.get(androidApp)
    const app = installed?.versionCode ? createAppUpdate(ctx, installed, fleet.target) : undefined
    const items = [latestItem, ...(app ? [appItem] : []), pcsItem, channelItem]
    const dot = owned(ctx, () =>
      derive(() => fleet.pcs.get().some(pc => pc.state?.notices?.length) || fleet.pending.get().some(pc => !pc.state?.later) || !!app?.offer.get()),
    )
    const pageBody = () => {
      sheet.prefetch()
      return loadPage().then(({ updatesPage }) => () => updatesPage(ctx.kit, fleet, open, app))
    }
    ctx.watch(settings, found => found?.page({ id: 'updates', label: 'Updates', icon: 'reload', group: 'app', order: 70, dot, items, body: pageBody }))
  },
})
