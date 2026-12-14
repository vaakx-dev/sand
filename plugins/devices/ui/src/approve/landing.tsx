import type { JoinRequest } from '@sand/devices-contract'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { reactView } from '@sand/device-screen/web'
import { useSignal } from '@sand/reactive'
import { Button } from '@sand/ui'
import { useState } from 'react'
import { deciding } from '../requests/decide'
import { kindIcon, viaTailscale } from '../requests/words'
import { Centered, Empty, ErrorLine, Mark } from '../shared/parts'
import { pinCode } from '../shared/pin'
import { leftWords } from '../shared/time'
import type { Ui } from '../ui'

const askedText = (request: JoinRequest) => {
  const over = viaTailscale(request.address) ? 'over Tailscale' : `from ${request.pcName}’s home wifi`
  return `It asked to use your PCs ${over}. Check it shows this code:`
}

function Decision({ ui, request, close }: { ui: Ui; request: JoinRequest; close(): void }) {
  const [work] = useState(() =>
    deciding(
      ui,
      () => request,
      device => {
        ui.toasts.show({ tone: 'success', title: `Allowed ${device.name}` })
        close()
      },
    ),
  )
  const disabled = useSignal(work.busy)
  return (
    <Centered>
      <Mark name={kindIcon(request.kind, request.platform)} size={24} />
      <h2>Allow {request.name}?</h2>
      <p>{askedText(request)}</p>
      <div className="py-2">{pinCode(request.code)}</div>
      <Button size="lg" className="w-full" variant="primary" disabled={disabled} onClick={() => void work.allow()}>
        Allow
      </Button>
      <Button size="lg" className="w-full" variant="ghost" disabled={disabled} onClick={work.deny}>
        Deny
      </Button>
      <small className="tabular-nums">{leftWords(request.expires, useSignal(ui.data.now))}</small>
    </Centered>
  )
}
export const approveLanding = (ui: Ui, id: string, close: () => void): SheetSpec => {
  function Landing() {
    const { pending } = ui.data.requests
    const request = useSignal(pending.value).find(item => item.id === id)
    const error = useSignal(pending.error)
    const loaded = useSignal(pending.loaded)
    if (request) return <Decision {...{ ui, request, close }} />
    if (error) return <ErrorLine text={`Couldn’t load the request: ${error}`} retry={pending.refresh} />
    return <Empty>{loaded ? 'This request has ended. Ask the other device to try again.' : 'Loading…'}</Empty>
  }
  return { label: 'Allow a new device', size: 'sm', alert: true, body: () => reactView(<Landing />), onClose: close }
}
