import type { JoinRequest } from '@sand/devices-contract'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { reactView } from '@sand/device-screen/web'
import { useSignal } from '@sand/reactive'
import { Button } from '@sand/ui'
import { deciding } from '../requests/decide'
import { promptAfter, promptCheck, promptTitle, whereWords } from '../requests/words'
import { Centered } from '../shared/parts'
import { pinCode } from '../shared/pin'
import { leftWords } from '../shared/time'
import type { Ui } from '../ui'

export const approvePrompt = (ui: Ui, request: JoinRequest, later: () => void): SheetSpec => {
  const { busy, allow, deny } = deciding(
    ui,
    () => request,
    device => ui.toasts.show({ tone: 'success', title: `Allowed ${device.name}` }),
  )
  const now = ui.data.now
  function Foot() {
    const disabled = useSignal(busy)
    return (
      <>
        <div className="flex min-w-0 flex-1 tabular-nums">{leftWords(request.expires, useSignal(now))}</div>
        <Button disabled={disabled} onClick={deny}>
          Deny
        </Button>
        <Button disabled={disabled} variant="primary" onClick={() => void allow()}>
          Allow
        </Button>
      </>
    )
  }
  return {
    label: promptTitle(request),
    size: 'sm',
    alert: true,
    closeButton: false,
    title: promptTitle(request),
    onClose: later,
    body: () =>
      reactView(
        <Centered>
          <p>{promptCheck(request)}</p>
          {pinCode(request.code)}
          <p>
            {whereWords(request, now.get())} {promptAfter(request)}
          </p>
        </Centered>,
      ),
    foot: () => reactView(<Foot />),
  }
}
