import { reactView, Watch, slot } from '@sand/web-client/web/contract'
import type { Markdown } from '@sand/markdown/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { derive } from '@sand/reactive'
import type { Addon } from '../../contract'
import { working } from '../rows'
import type { FeatureStore } from '../store'
import { addonControls, addonLine } from './controls'
import { extrasSection } from './extras'

interface PageParts {
  kit: Kit
  store: FeatureStore
  markdown: () => Markdown | undefined
}

const picture = (store: FeatureStore, addon: Addon) => (file: string, alt: string) => {
  if (!addon.pictures.includes(file)) return undefined
  const url = store.picture(addon.id, file)
  return reactView(
    <div className="my-2 overflow-hidden rounded-md ring-1 ring-neutral-800">
      <Watch source={url}>{src => (src ? <img src={src} alt={alt} className="block w-full" /> : null)}</Watch>
    </div>,
  )
}

const readme = ({ store, markdown }: PageParts, addon: Addon) => {
  const render = markdown()
  if (!addon.readme) return null
  if (!render) return reactView(<div className="whitespace-pre-wrap text-sm text-neutral-200">{addon.readme}</div>)
  return reactView(<div className="flex min-w-0 flex-col">{slot(render.nodes(addon.readme, { image: picture(store, addon), size: 'reading' }))}</div>)
}

const head = ({ kit, store }: PageParts, addon: Addon) => {
  const choice = store.choice.get()!
  const feature = choice.features.find(found => found.id === addon.id)
  const line = addonLine(choice, addon, feature)
  return reactView(
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        <p className="text-neutral-400">{slot(addon.summary)}</p>
        {slot(addon.source ? <p className="text-neutral-500">{`From ${addon.source.label}`}</p> : null)}
        {slot(line ? <p className="text-neutral-500">{slot(line)}</p> : null)}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {slot(working(kit, store, addon.id))}
        {slot(addonControls(kit, store, choice, addon, feature))}
      </div>
    </div>,
  )
}

const addonPage = (parts: PageParts, id: string) => {
  const state = derive(() => JSON.stringify(parts.store.choice.get() ?? null))
  return reactView(
    <div className="flex flex-col gap-5">
      <Watch source={state}>
        {() => {
          const addon = parts.store.addon(id)
          if (!addon) return parts.kit.loadingState()
          const choice = parts.store.choice.get()
          return reactView(
            <div className="contents">
              {slot(head(parts, addon))}
              {slot(choice ? extrasSection(parts.kit, parts.store, choice, addon) : null)}
              {slot(readme(parts, addon))}
            </div>,
          )
        }}
      </Watch>
    </div>,
  )
}

export { addonPage, type PageParts }
