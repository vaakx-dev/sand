import { pairHandoff } from '@sand/devices-contract'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { errorMessage } from '@sand/util'
import { reactView } from '@sand/device-screen/web'
import { sig, useSignal, useComputed } from '@sand/reactive'
import { Button } from '@sand/ui'
import type { Ui } from '../ui'

const tailscaleApp = 'https://tailscale.com/download'

export const anywhereSheet = (ui: Ui, close: () => void): SheetSpec => {
  const busy = sig(false)
  const error = sig('')
  const home = () => ui.data.nameOf(ui.data.homeId())

  const go = async () => {
    busy.set(true)
    error.set('')
    try {
      const link = await ui.ctx.wire.call(pairHandoff, {})
      const away = link.links.find(share => share.route.kind === 'tailscale' && share.url.startsWith('https:'))
      if (!away) throw new Error(`${home()} has no secure Tailscale address yet. Turn on Reach from anywhere first`)
      location.assign(away.url)
    } catch (failure) {
      error.set(`Couldn’t set it up: ${errorMessage(failure)}`)
      busy.set(false)
    }
  }

  function Body() {
    const failure = useSignal(error)
    return (
      <>
        <p>sand opens its secure Tailscale address and keeps this phone paired there too.</p>
        <p>This phone needs the Tailscale app, signed in to the same account as {useComputed(home)}.</p>
        <a href={tailscaleApp} target="_blank" rel="noreferrer">
          Get Tailscale
        </a>
        {failure && (
          <p role="alert" className="text-danger-400">
            {failure}
          </p>
        )}
      </>
    )
  }
  function Foot() {
    return (
      <>
        <Button onClick={close}>Not now</Button>
        <Button variant="primary" disabled={useSignal(busy)} onClick={go}>
          Continue
        </Button>
      </>
    )
  }
  return {
    label: 'Use this phone from anywhere',
    title: 'Use this phone from anywhere',
    size: 'sm',
    body: () => reactView(<Body />),
    foot: () => reactView(<Foot />),
    onClose: close,
  }
}
