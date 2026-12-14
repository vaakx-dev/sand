import type { Wire } from '@sand/devices-contract'
import { settingMark } from '@sand/settings/contract'
import type { Toasts } from '@sand/toasts/contract'
import { type Sig, useSignal } from '@sand/reactive'
import { DeviceRow, DeviceSection, reactView } from '@sand/device-screen/web'
import { Switch } from '@sand/ui'
import { useState } from 'react'
import { type MomentKind, momentKinds, moments, notifyMoment } from '../contract'
import type { PushChannel, Support } from './channel'

export interface PageDeps {
  wire: Wire
  toasts: Toasts
  on: Sig<boolean>
  key: Sig<string | undefined>
  off: Sig<MomentKind[]>
  channel: PushChannel
  device(): string
}

const toastId = 'notify'

const unavailable: Record<Exclude<Support, 'ready'>, string> = {
  insecure: 'Needs HTTPS, such as Tailscale HTTPS',
  install: 'Add sand to your Home Screen first',
  missing: 'This browser can’t show notifications',
}

const blockedText = 'Blocked. Allow them in site settings'

function Notifications({ page }: { page: PageDeps }) {
  const { wire, toasts, channel, device } = page
  const enabled = useSignal(page.on)
  const pushKey = useSignal(page.key)
  const off = useSignal(page.off)
  const [blocked, setBlocked] = useState(() => channel.blocked())
  const [busy, setBusy] = useState(false)
  const supported = channel.support()
  const problem = supported !== 'ready' ? unavailable[supported] : blocked ? blockedText : null
  const disabled = supported !== 'ready' || !pushKey || busy || (blocked && !enabled)
  const toggle = async (turningOn: boolean) => {
    if (!pushKey) return
    setBusy(true)
    try {
      await toasts.attempt(
        turningOn ? 'Couldn’t turn notifications on' : 'Couldn’t turn notifications off',
        () => (turningOn ? channel.subscribe(pushKey) : channel.unsubscribe()),
        { id: toastId },
      )
    } finally {
      setBlocked(channel.blocked())
      setBusy(false)
    }
  }
  const setMoment = (kind: MomentKind, on: boolean) =>
    void toasts.attempt('Couldn’t change notifications', () => wire.call(notifyMoment, { kind, on }), { id: toastId })
  const reset = off.length > 0 && (
    <button type="button" title="Reset to default" aria-label="Reset to default" onClick={() => off.forEach(kind => setMoment(kind, true))}>
      ↺
    </button>
  )
  return (
    <div className="flex flex-col gap-6">
      <DeviceSection title={device()}>
        <DeviceRow title="Notify this device" detail={problem} toggle {...settingMark('notify-device')}>
          <Switch label="Notify this device" checked={enabled} disabled={disabled} onCheckedChange={toggle} />
        </DeviceRow>
      </DeviceSection>
      <DeviceSection title="Notify every device about" action={reset} {...settingMark('notify-moments')}>
        {momentKinds.map(kind => (
          <DeviceRow key={kind} title={moments[kind].label} toggle>
            <Switch checked={!off.includes(kind)} label={`Notify about ${moments[kind].label}`} onCheckedChange={on => setMoment(kind, on)} />
          </DeviceRow>
        ))}
      </DeviceSection>
    </div>
  )
}

export const notificationsPage = (page: PageDeps) => reactView(<Notifications page={page} />)
