import { Watch, reactView, Rows } from '@sand/web-client/web/contract'
import { settingMark } from '@sand/settings/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { Sig } from '@sand/reactive'
import { actionButton, fleetAction, pcActionKind } from '../actions'
import type { Fleet, PcView } from '../fleet/model'
import { channelNames, versionText } from '../fleet/text'
import { pcStatusLine } from '../pc-line'
import { pcsItem } from './items'
import { pcMenu } from './pc-menu'

const channelButton = (kit: Kit, fleet: Fleet) => {
  const { secondaryAction } = kit
  const channel = fleet.channel.get()
  if (!channel) return null
  return secondaryAction({ size: 'sm', disabled: () => fleet.busy.get(), onClick: () => void fleet.setChannel(channel) }, `Use ${channelNames[channel]}`)
}

const controlKind = (pc: PcView) => (pc.status.kind === 'channel' ? 'channel' : pcActionKind(pc))

const pcRow = (kit: Kit, row: Sig<PcView>, fleet: Fleet) => {
  const { contextMenu, settingsRow } = kit
  const menu = contextMenu()
  const control = (kind: ReturnType<typeof controlKind>) => {
    if (kind === 'channel') return channelButton(kit, fleet)
    return kind ? actionButton(kit, fleetAction(fleet, row.get().key, kind)) : null
  }
  const spec = () => pcMenu(row.get(), fleet)
  return settingsRow(
    {
      ...menu.target(spec),
      title: () => row.get().name,
      detail: pcStatusLine(kit, row, fleet, () => versionText(row.get().state?.current, fleet.target.get())),
    },
    reactView(<Watch source={row.map(controlKind)}>{control}</Watch>),
    menu.button(spec),
    menu.view(),
  )
}

export const pcsSection = (kit: Kit, fleet: Fleet) => {
  const { settingsSection } = kit
  return settingsSection(
    { ...settingMark(pcsItem.id), title: pcsItem.label },
    reactView(
      <Rows items={fleet.pcs} identify={pc => pc.key}>
        {row => pcRow(kit, row, fleet)}
      </Rows>,
    ),
  )
}
