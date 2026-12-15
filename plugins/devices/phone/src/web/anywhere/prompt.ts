import { deferredView } from '@sand/device-screen/deferred'
import { place, lazySheetSlot } from '@sand/ui-shell/contract'
import { derive, effect, stored, untrack } from '@sand/reactive'
import type { Dispose } from 'drydock'
import type { Ui } from '../ui'

const recent = 10 * 60_000

const homeWifiPage = () => location.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)

export const anywherePrompt = (ui: Ui) => {
  const dismissed = stored('sand.anywhere.dismissed', false)
  const doneSeen = stored(`sand.anywhere.done.${location.origin}`, false)
  const sheet = lazySheetSlot(ui.ctx, () => import('./sheet'))
  const device = derive(() => {
    const state = ui.data.paired.get()
    return state.phase === 'paired' ? state.device : undefined
  })
  const needsTailscale = derive(() => device.get()?.kind === 'phone' && homeWifiPage() && !dismissed.get())
  effect(() => {
    if (needsTailscale.get() && !ui.data.home.tailscale.loaded.get()) untrack(() => void ui.data.home.tailscale.refresh())
  })
  const offer = derive(() => {
    const serving = ui.data.home.tailscale.value.get()
    return needsTailscale.get() && Boolean(serving?.serving && serving.httpsUrl)
  })
  const arrived = derive(() => {
    const keys = device.get()?.keys ?? []
    const here = keys.find(key => key.origin === location.origin)
    return location.protocol === 'https:' && keys.length > 1 && Boolean(here && Date.now() - here.added < recent) && !doneSeen.get()
  })

  const open = () => sheet.open(({ anywhereSheet }) => anywhereSheet(ui, sheet.close))
  const offerBanner = () => deferredView(ui.ctx, async () => (await import('./banners')).offerView(open, () => dismissed.set(true)))
  const doneBanner = () => deferredView(ui.ctx, async () => (await import('./banners')).doneView(() => doneSeen.set(true)))
  let unplace: Dispose | undefined
  effect(() => {
    const view = offer.get() ? offerBanner : arrived.get() ? doneBanner : undefined
    untrack(() => {
      void unplace?.()
      unplace = view ? place(ui.ctx, 'top', view, 5) : undefined
    })
  })
}
