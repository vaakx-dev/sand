import { DeviceRow, DeviceSection, reactView } from '@sand/device-screen/web'
import type { DeviceRecord } from '@sand/devices-contract'
import { featureState } from '@sand/features/contract'
import { useSignal, useComputed } from '@sand/reactive'
import { settingMark } from '@sand/settings/contract'
import { Button, Icon } from '@sand/ui'
import { Pencil, Plus } from 'lucide'
import { RequestRow } from '../requests/row'
import { kindIcon } from '../requests/words'
import { Empty, ErrorLine, Mark, Remove } from '../shared/parts'
import { canRename, renameDevice } from '../shared/rename'
import { agoWords } from '../shared/time'
import { StatusLine } from '../status/dot'
import { Switches } from '../details/switches'
import type { Ui } from '../ui'
import { PCs } from './pcs/section'

function Device({ ui, device }: { ui: Ui; device: DeviceRecord }) {
  const self = device.id === ui.ctx.pcs.self()
  const seen = useComputed(() => ui.data.devices.seenOf(device.id))
  const online = self || !!seen?.online
  const now = useSignal(ui.data.now)
  const agent = device.kind === 'agent'
  const reach = device.kind === 'phone' && (device.keys.some(key => key.origin?.startsWith('https:')) ? 'works at home and away' : 'home wifi only')
  const status = online ? 'Connected now' : seen ? `Last seen ${agoWords(seen.at, now)}` : 'Not connected'
  const words = agent
    ? [device.agent && (device.agent.access === 'read' ? 'Reads threads' : 'Starts and messages threads'), online && 'Working now']
    : [self && ui.device(), status, reach]
  return (
    <DeviceRow
      lead={<Mark name={kindIcon(device.kind)} />}
      title={device.name}
      detail={<StatusLine label={words.filter(Boolean).join(' · ')} tone={online ? 'ok' : 'off'} />}
    >
      {!agent && canRename(ui) && (
        <Button size="sm" style={{ padding: 0 }} variant="ghost" title="Rename" aria-label="Rename" onClick={() => void renameDevice(ui, device)}>
          <Icon node={Pencil} size={14} />
        </Button>
      )}
      <Remove ui={ui} id={device.id} />
    </DeviceRow>
  )
}

function Devices({ ui }: { ui: Ui }) {
  const { data, open } = ui
  const { devices, requests } = data
  const now = useSignal(data.now)
  const waiting = useSignal(requests.pending.value).filter(item => item.expires > now)
  const live = useSignal(devices.records.value).filter(record => !record.removed)
  const self = ui.ctx.pcs.self()
  const phones = live
    .filter(device => device.kind === 'phone' || device.kind === 'browser')
    .sort((a, b) => Number(b.id === self) - Number(a.id === self) || b.updated - a.updated)
  const agents = live.filter(device => device.kind === 'agent')
  const served = useComputed(() => ui.ctx.get(featureState)?.on('outside') !== false)
  const loaded = useSignal(devices.records.loaded)
  const error = useSignal(devices.records.error)
  const unseen = useSignal(devices.seen.error)
  const prefetch = () => {
    open.prefetch.sheet()
    open.prefetch.why()
  }
  const add = (label: string, run: () => void) => (
    <Button variant="ghost" size="sm" aria-label={label} onClick={run} icon={<Icon node={Plus} size={14} />}>
      Add
    </Button>
  )
  const row = (device: DeviceRecord) => <Device key={device.id} {...{ ui, device }} />
  return (
    <div className="flex flex-col gap-6" onFocus={prefetch} onPointerEnter={prefetch}>
      {waiting.length > 0 && (
        <DeviceSection title="Asking to join">
          {waiting.map(request => (
            <RequestRow key={request.id} {...{ ui, request }} />
          ))}
        </DeviceSection>
      )}
      <PCs ui={ui} add={add('Add a PC', () => open.add('list'))} />
      <DeviceSection title="Phones and browsers" action={add('Add a phone or browser', () => open.add('phone'))} {...settingMark('phones')}>
        {!loaded && !error && <Empty>Loading…</Empty>}
        {phones.map(row)}
        {loaded && !phones.length && <Empty>No phones or browsers yet.</Empty>}
        {error && <ErrorLine text={`Couldn’t load your devices: ${error}`} retry={devices.refresh} />}
        {unseen && <ErrorLine text={`Couldn’t tell which devices are connected: ${unseen}`} retry={devices.seen.refresh} />}
      </DeviceSection>
      <DeviceSection title="Agents" action={served && add('Add an agent', open.agent)} {...settingMark('agents')}>
        {agents.map(row)}
        {loaded && !agents.length && <Empty>{served ? 'No agents yet.' : 'Outside access is off. Turn it on in Settings → Add-ons.'}</Empty>}
      </DeviceSection>
      <Switches ui={ui} settings={data.home} online />
    </div>
  )
}
export const devicesPage = (ui: Ui) => {
  ui.data.refresh()
  return reactView(<Devices ui={ui} />)
}
