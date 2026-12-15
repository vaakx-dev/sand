import { DeviceRow } from '@sand/device-screen/web'
import type { DeviceRecord, JoinRequest } from '@sand/devices-contract'
import { useSignal } from '@sand/reactive'
import { Button } from '@sand/ui'
import { useState } from 'react'
import { Mark } from '../shared/parts'
import { leftWords } from '../shared/time'
import type { Ui } from '../ui'
import { deciding } from './decide'
import { askedWords, kindIcon } from './words'

export function RequestRow({ ui, request, allowed }: { ui: Ui; request: JoinRequest; allowed?(device: DeviceRecord): void }) {
  const [work] = useState(() => deciding(ui, () => request, allowed))
  const busy = useSignal(work.busy)
  const now = useSignal(ui.data.now)
  const asked = askedWords(request, now)
  const code = <code>{request.code}</code>
  const detail =
    request.kind === 'pc' ? (
      <>
        {asked} · code {code}
      </>
    ) : (
      <>
        Code {code} · {allowed ? leftWords(request.expires, now) : asked.replace(/^A/, 'a')}
      </>
    )
  return (
    <DeviceRow lead={<Mark name={kindIcon(request.kind, request.platform)} />} title={request.name} detail={detail}>
      <Button size="sm" aria-label="Deny" disabled={busy} onClick={work.deny}>
        {allowed ? '×' : 'Deny'}
      </Button>
      <Button size="sm" variant="primary" disabled={busy} onClick={() => void work.allow()}>
        Allow
      </Button>
    </DeviceRow>
  )
}
