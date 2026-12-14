import type { OutgoingJoin } from '@sand/devices-contract'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { reactView, DeviceRow } from '@sand/device-screen/web'
import { useSignal, useComputed } from '@sand/reactive'
import { Button } from '@sand/ui'
import { useEffect, useState } from 'react'
import { type FoundPc, groupFound, description } from '../add/found'
import { othersThan } from '../add/joining'
import { joinedText } from '../add/words'
import { kindIcon } from '../requests/words'
import { Centered, Done, Mark } from '../shared/parts'
import { pinCode } from '../shared/pin'
import { leftWords } from '../shared/time'
import type { Ui } from '../ui'

type Offer = { step: 'offer' } | { step: 'wait'; join: OutgoingJoin } | { step: 'done'; title: string; text: string }

export const joinOfferSheet = (ui: Ui, dismiss: () => void, close: () => void): SheetSpec => {
  function OfferBody() {
    const [state, setState] = useState<Offer>({ step: 'offer' })
    const [busy, setBusy] = useState(false)
    const found = groupFound(useSignal(ui.data.joins.found.value).filter(pc => !pc.paired))
    const here = useComputed(() => ui.data.nameOf(ui.data.homeId()))
    const now = useSignal(ui.data.now)
    useEffect(
      () =>
        ui.data.joins.onResult((result, join) => {
          if (state.step !== 'wait' || state.join.id !== result.id) return
          if (result.outcome !== 'approved') return setState({ step: 'offer' })
          setState({ step: 'done', title: `${here} joined your PCs`, text: joinedText(othersThan(ui, ui.data.homeId()).concat(join?.name ?? [])) })
        }),
      [state, here],
    )
    const join = async (pc: FoundPc) => {
      const [first] = pc.urls
      if (!first) return
      setBusy(true)
      const started = await ui.toasts.attempt(`Couldn’t ask ${pc.name} to let ${here} in`, () => ui.data.joins.join(first.url, first.id))
      setBusy(false)
      if (started?.code) setState({ step: 'wait', join: started })
    }
    if (state.step === 'wait')
      return (
        <Centered>
          <h2>Tap Allow on any of your devices</h2>
          <p>Your phone and browsers will ask. Check they show this code:</p>
          {pinCode(state.join.code)}
          <p>Waiting for Allow… {leftWords(state.join.expires, now)}</p>
          <Button onClick={() => setState({ step: 'offer' })}>Cancel</Button>
        </Centered>
      )
    if (state.step === 'done')
      return (
        <Centered>
          <Done {...state} />
          <Button variant="primary" onClick={close}>
            Start a thread
          </Button>
        </Centered>
      )
    return (
      <div className="flex flex-col gap-4">
        <h2>Join {found[0]?.name ?? 'your'}’s PCs?</h2>
        <p>sand found your other PCs on this wifi. Join them to use their threads and accounts from here, and this PC from them.</p>
        {found.map(pc => (
          <DeviceRow key={pc.id} title={pc.name} detail={description(pc)} lead={<Mark name={kindIcon('pc', pc.platform)} />}>
            <Button variant="primary" disabled={busy} onClick={() => void join(pc)}>
              Join
            </Button>
          </DeviceRow>
        ))}
        <Button variant="ghost" onClick={dismiss}>
          Use {here} on its own
        </Button>
      </div>
    )
  }
  return { label: 'Join your other PCs', closeButton: false, body: () => reactView(<OfferBody />), onClose: close }
}
