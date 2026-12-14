import { When, Rows, reactView } from '@sand/web-client/web/contract'
import type { PluginOffer } from '@sand/host-plugin-sync/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { plural } from '@sand/util'
import { derive, type Sig } from '@sand/reactive'
import { groupOffers, offerSummary, type OfferGroup } from './offers'
import type { SyncSource } from './source'

const detail = (offer: PluginOffer) => {
  if (offer.kind === 'removed') return `Deleted on ${offer.peerName}`
  const files = offer.kind === 'changed' ? `${plural(offer.files, 'file')} changed` : `New · ${plural(offer.files, 'file')}`
  return `${files}${offer.both ? ' · also changed on this PC' : ''}`
}

const offerRow = ({ quietButton, settingsRow }: Kit, source: SyncSource, offer: Sig<PluginOffer>, busy: () => boolean) =>
  settingsRow(
    { title: () => offer.get().plugin, detail: () => detail(offer.get()) },
    quietButton({ size: 'sm', disabled: busy, onClick: () => void source.apply(offer.get().peer, [offer.get().plugin]) }, 'Apply'),
  )

const groupActions = ({ quietButton }: Kit, source: SyncSource, group: Sig<OfferGroup>, busy: () => boolean) => {
  const names = () => group.get().offers.map(offer => offer.plugin)
  return [
    quietButton({ size: 'sm', disabled: busy, onClick: () => void source.skip(group.get().peer, names()) }, 'Skip all'),
    quietButton({ size: 'sm', disabled: busy, onClick: () => void source.apply(group.get().peer, names()) }, 'Apply all'),
  ]
}

const groupSection = (kit: Kit, source: SyncSource, group: Sig<OfferGroup>, busy: () => boolean) => {
  const { settingsSection } = kit
  return settingsSection(
    { title: () => offerSummary(group.get()), action: groupActions(kit, source, group, busy) },
    reactView(
      <Rows<PluginOffer> items={derive(() => group.get().offers)} identify={offer => `${offer.plugin}:${offer.kind}`}>
        {offer => offerRow(kit, source, offer, busy)}
      </Rows>,
    ),
  )
}

export const changesSection = (kit: Kit, source: SyncSource) => {
  const busy = () => source.busy.get() !== undefined
  const groups = derive(() => groupOffers(source.state.get()?.offers ?? []))
  return reactView(
    <When source={() => groups.get().length > 0}>
      {() => (
        <div className="flex flex-col gap-6">
          <Rows items={groups} identify={group => group.peer}>
            {group => groupSection(kit, source, group, busy)}
          </Rows>
        </div>
      )}
    </When>,
  )
}
