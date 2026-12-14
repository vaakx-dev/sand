import { DeviceSection, reactView } from '@sand/device-screen/web'
import { type PeerView, peersChange, peersList } from '@sand/devices-contract'
import { useSignal } from '@sand/reactive'
import { Button, Icon } from '@sand/ui'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { Copy, RefreshCw, ExternalLink } from 'lucide'
import { useEffect } from 'react'
import { feed } from '../data/feed'
import { Dot } from '../status/dot'
import type { Ui } from '../ui'
import { adviceOf } from './advice'
import { Attempts } from './attempts'
import type { Facts } from './facts'
import { diagnosticsText } from './report'
import { summaryOf } from './summary'

export const diagnosisSheet = (ui: Ui, pc: string, close: () => void): SheetSpec => {
  const { data } = ui
  const peers = feed(() => ui.ctx.wire.call(peersList, {}), [] as PeerView[])
  const facts = (): Facts => {
    const home = data.homeId()
    return {
      pc,
      name: data.nameOf(pc),
      device: ui.device(),
      home,
      homeName: data.nameOf(home),
      view: ui.ctx.pcs.get(pc),
      diagnosis: ui.ctx.pcs.diagnosis(pc),
      homeView: peers.value.get().find(peer => peer.id === pc),
      homeError: peers.error.get(),
      homeLan: data.home.network.value.get()?.routes.find(route => route.kind === 'lan')?.url,
      nameOf: data.nameOf,
    }
  }
  function Diagnosis() {
    useSignal(data.changes.version)
    useSignal(data.devices.records.value)
    useSignal(peers.value)
    useSignal(peers.error)
    useSignal(data.home.network.value)
    useEffect(() => {
      const stop = ui.ctx.wire.on(peersChange, list => peers.value.set(list))
      void peers.refresh()
      return () => {
        void stop()
      }
    }, [])
    const current = facts()
    const { title, text, tone } = summaryOf(current)
    return (
      <div className="flex flex-col gap-6">
        <div className="flex items-start gap-3 wrap-anywhere">
          <Dot tone={tone} label={title} />
          <div>
            <h2 className="ui-section-head">{title}</h2>
            {text && <p>{text}</p>}
          </div>
        </div>
        <Attempts facts={current} />
        <DeviceSection title="What to try">
          <ol style={{ listStyleType: 'decimal' }} className="flex flex-col gap-3 py-2 pl-6">
            {adviceOf(ui, current).map(({ text, action }) => (
              <li key={text}>
                <p>{text}</p>
                {action && (
                  <Button size="sm" onClick={action.run} iconRight={action.external && <Icon node={ExternalLink} size={14} />}>
                    {action.label}
                  </Button>
                )}
              </li>
            ))}
          </ol>
        </DeviceSection>
      </div>
    )
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(diagnosticsText(facts()))
      ui.toasts.show({ tone: 'success', title: 'Diagnostics copied' })
    } catch (error) {
      ui.toasts.error('Couldn’t copy the diagnostics', error)
    }
  }
  const retry = () => {
    ui.ctx.pcs.retry(pc)
    void peers.refresh()
  }
  return {
    label: 'Why can’t I connect?',
    title: 'Why can’t I connect?',
    body: () => reactView(<Diagnosis />),
    foot: () =>
      reactView(
        <>
          <Button onClick={copy} icon={<Icon node={Copy} size={14} />}>
            Copy diagnostics
          </Button>
          <span className="flex-1" />
          <Button variant="primary" onClick={retry} icon={<Icon node={RefreshCw} size={14} />}>
            Retry now
          </Button>
        </>,
      ),
    onClose: close,
  }
}
