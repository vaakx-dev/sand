import { reactView } from '@sand/device-screen/web'
import { Banner, Button } from '@sand/ui'
import { place, sheetSlot } from '@sand/ui-shell/contract'
import { derive, effect, stored, untrack } from '@sand/reactive'
import type { Dispose } from 'drydock'
import type { Ui } from '../ui'
import { anywhereSheet } from './sheet'

const recent = 10 * 60_000

const homeWifiPage = () => location.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)

export const anywherePrompt = (ui: Ui) => {
  const dismissed = stored('sand.anywhere.dismissed', false)
  const doneSeen = stored(`sand.anywhere.done.${location.origin}`, false)
  const sheet = sheetSlot(ui.ctx)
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

  const open = () => sheet.open(() => anywhereSheet(ui, sheet.close))
  const offerView = () =>
    reactView(
      <Banner
        tone="info"
        title="Use this phone from anywhere"
        action={
          <Button size="sm" variant="primary" onClick={open}>
            Set up
          </Button>
        }
        onDismiss={() => dismissed.set(true)}
      >
        Right now it only works on your home wifi.
      </Banner>,
    )
  const doneView = () =>
    reactView(
      <Banner tone="success" title="This phone works anywhere now" onDismiss={() => doneSeen.set(true)}>
        Add this page to your home screen and open sand from there.
      </Banner>,
    )
  let unplace: Dispose | undefined
  effect(() => {
    const view = offer.get() ? offerView : arrived.get() ? doneView : undefined
    untrack(() => {
      void unplace?.()
      unplace = view ? place(ui.ctx, 'top', view, 5) : undefined
    })
  })
}
