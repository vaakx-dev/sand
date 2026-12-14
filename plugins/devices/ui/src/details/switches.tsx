import { DeviceRow, DeviceSection } from '@sand/device-screen/web'
import { useComputed, useSignal } from '@sand/reactive'
import { settingMark } from '@sand/settings/contract'
import { Banner, Button, Switch } from '@sand/ui'
import { useState } from 'react'
import type { PcSettings } from '../data/pc-settings'
import { CopyButton, Empty, ErrorLine } from '../shared/parts'
import { tailscaleProblem } from '../switches/problem'
import type { Ui } from '../ui'

interface Props {
  ui: Ui
  settings: PcSettings
  online: boolean
}
export function Switches({ ui, settings, online }: Props) {
  const { network, tailscale, pc } = settings
  const name = useComputed(() => ui.data.nameOf(pc))
  const remote = useComputed(() => {
    ui.data.changes.version.get()
    const status = ui.ctx.pcs.get(pc)?.status
    return status?.phase === 'connected' && status.route.kind !== 'local'
  })
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const tail = useSignal(tailscale.value)
  const open = useSignal(network.value)?.scope === 'network'
  const tailLoaded = useSignal(tailscale.loaded),
    netLoaded = useSignal(network.loaded)
  const tailError = useSignal(tailscale.error),
    netError = useSignal(network.error)
  const tailMissing = useSignal(tailscale.missing),
    netMissing = useSignal(network.missing)
  const problem = tail && tailscaleProblem(tail, name)
  const offline = <Empty>Connect to {name} to change this.</Empty>
  const apply = async (field: 'network' | 'https', on: boolean) => {
    setConfirm(false)
    setBusy(true)
    try {
      if (field === 'network') await ui.toasts.attempt(`Couldn’t change who can reach ${name}`, () => settings.setScope(on ? 'network' : 'local'))
      else await ui.toasts.attempt(`Couldn’t turn ${on ? 'on' : 'off'} Reach from anywhere on ${name}`, () => settings.setHttps(on))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {!tailMissing && (
        <DeviceSection title="Reach from anywhere">
          {!online ? (
            offline
          ) : (
            <>
              {!tailLoaded && !tailError && <Empty>Loading…</Empty>}
              {tailError && <ErrorLine text={`Couldn’t check Tailscale on ${name}: ${tailError}`} retry={tailscale.refresh} />}
              {tailLoaded && (
                <DeviceRow title="Tailscale" toggle {...settingMark('tailscale')}>
                  <Switch
                    label="Reach from anywhere with Tailscale"
                    checked={!!tail?.https}
                    disabled={busy || !tail?.installed || !(tail.running || tail.https)}
                    onCheckedChange={on => void apply('https', on)}
                  />
                </DeviceRow>
              )}
              {tail?.serving && tail.httpsUrl && (
                <DeviceRow title="Address for phones" detail={<code>{tail.httpsUrl}</code>}>
                  <CopyButton text={tail.httpsUrl} />
                </DeviceRow>
              )}
              {problem && (
                <DeviceRow title={<span className="text-danger-400">{problem.text}</span>}>
                  {problem.fix && (
                    <a href={problem.fix.url} target="_blank" rel="noreferrer">
                      {problem.fix.label}
                    </a>
                  )}
                </DeviceRow>
              )}
            </>
          )}
        </DeviceSection>
      )}
      {!netMissing && (
        <DeviceSection title="Network">
          {!online ? (
            offline
          ) : (
            <>
              {!netLoaded && !netError && <Empty>Loading…</Empty>}
              {netError && <ErrorLine text={`Couldn’t check ${name}’s network setting: ${netError}`} retry={network.refresh} />}
              {netLoaded && (
                <DeviceRow title="Open to your network" toggle {...settingMark('network')}>
                  <Switch
                    label="Open to your network"
                    checked={open}
                    disabled={busy}
                    onCheckedChange={on => (open && remote ? setConfirm(!confirm) : void apply('network', on))}
                  />
                </DeviceRow>
              )}
              {confirm && (
                <Banner
                  tone="warning"
                  title={`${ui.device()} reaches ${name} over your network, so it will lose its connection.`}
                  action={
                    <Button size="sm" variant="primary" onClick={() => void apply('network', false)}>
                      Turn off anyway
                    </Button>
                  }
                />
              )}
            </>
          )}
        </DeviceSection>
      )}
    </>
  )
}
