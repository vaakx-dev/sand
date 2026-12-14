import { DeviceSection, reactView } from '@sand/device-screen/web'
import type { DeviceRecord } from '@sand/devices-contract'
import { sig, useSignal, useComputed } from '@sand/reactive'
import { Button, Icon, ListRow } from '@sand/ui'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { ChevronRight, QrCode, SquareTerminal } from 'lucide'
import { useEffect, useState } from 'react'
import { RequestRow } from '../requests/row'
import { Done, SheetBody } from '../shared/parts'
import { canRename, renameDevice } from '../shared/rename'
import type { AddStep, Ui } from '../ui'
import type { AddView } from './done'
import { Found } from './found'
import { Install } from './install'
import { whenJoined } from './joining'
import { Link } from './link'
import { Phone } from './phone'

const titles: Record<AddStep, string> = { list: 'Add', phone: 'Add a phone or browser', install: 'Install sand on a new PC', link: 'Use a link instead' }

export const addSheet = (ui: Ui, start: AddStep, close: () => void): SheetSpec => {
  const view = sig<AddView>(start)
  const go = (step: AddView) => view.set(step)
  function Add() {
    const step = useSignal(view)
    const [joined, setJoined] = useState<DeviceRecord[]>([])
    const several = useComputed(ui.several)
    const requests = useSignal(ui.data.requests.pending.value)
    const now = useSignal(ui.data.now)
    const pending = requests.filter(request => request.expires > now)
    useEffect(() => whenJoined(ui, (title, text) => go({ title, text })), [])
    if (typeof step !== 'string')
      return (
        <>
          <Done {...step} />
          {step.again && <Button onClick={() => go('phone')}>Add another</Button>}
        </>
      )
    if (step === 'phone') return <Phone ui={ui} done={go} />
    if (step === 'link') return <Link ui={ui} done={go} />
    if (step === 'install') return <Install ui={ui} />
    return (
      <div className="flex flex-col gap-6">
        {(pending.length > 0 || joined.length > 0) && (
          <DeviceSection title="Asking to join">
            {joined.map(device => (
              <ListRow
                key={device.id}
                title={ui.data.devices.nameOf(device.id) ?? device.name}
                subtitle="Joined"
                trailing={
                  canRename(ui) && (
                    <Button variant="ghost" onClick={() => void renameDevice(ui, device)}>
                      Rename…
                    </Button>
                  )
                }
              />
            ))}
            {pending.map(request => (
              <RequestRow key={request.id} {...{ ui, request }} allowed={device => setJoined(list => [...list, device])} />
            ))}
          </DeviceSection>
        )}
        {several && <Found ui={ui} useLink={() => go('link')} />}
        <DeviceSection title="More ways">
          <ListRow
            trailing={<Icon node={ChevronRight} size={14} />}
            leading={<Icon node={QrCode} />}
            title="Show a QR for a phone or browser"
            onClick={() => go('phone')}
          />
          {several && (
            <ListRow
              trailing={<Icon node={ChevronRight} size={14} />}
              leading={<Icon node={SquareTerminal} />}
              title="Install sand on a new PC"
              onClick={() => go('install')}
            />
          )}
        </DeviceSection>
      </div>
    )
  }
  return {
    label: 'Add',
    look: 'bare',
    title: () => {
      const step = view.get()
      return typeof step === 'string' ? titles[step] : ''
    },
    back: () => {
      const step = view.get()
      return typeof step === 'string' && step !== 'list' ? () => go('list') : undefined
    },
    body: () =>
      reactView(
        <SheetBody>
          <Add />
        </SheetBody>,
      ),
    onClose: close,
  }
}
