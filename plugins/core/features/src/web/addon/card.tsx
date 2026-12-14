import { reactView, Watch, slot } from '@sand/web-client/web/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { Addon } from '../../contract'
import type { FeatureStore } from '../store'

const coverFile = ({ pictures, cover }: Addon) => cover ?? pictures[0]

const coverOf = (store: FeatureStore, addon: Addon) => {
  const file = coverFile(addon)
  if (!file) return null
  const url = store.picture(addon.id, file)
  return reactView(
    <div className="aspect-video w-full overflow-hidden rounded-t-md bg-neutral-950">
      <Watch source={url}>{src => (src ? <img src={src} alt={`${addon.label} in use`} className="h-full w-full object-contain" /> : null)}</Watch>
    </div>,
  )
}

const addonCard = (kit: Kit, store: FeatureStore, addon: Addon, open: (id: string) => void) =>
  kit.plainButton(
    { class: 'flex min-w-0 flex-col overflow-hidden rounded-md text-left ring-1 ring-neutral-800 hover:bg-neutral-950', onClick: () => open(addon.id) },
    coverOf(store, addon),
    reactView(
      <div className="flex min-w-0 flex-col gap-1 p-3">
        {slot(kit.rowName(addon.label))}
        <span className="text-xs text-neutral-500">{slot(addon.summary)}</span>
      </div>,
    ),
  )

export { addonCard, coverFile }
