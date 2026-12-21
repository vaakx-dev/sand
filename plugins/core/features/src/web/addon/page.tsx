import { Watch } from '@sand/web-client/web/contract'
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
  return (
    <div className="my-2 overflow-hidden rounded-md ring-1 ring-neutral-800">
      <Watch source={url}>{src => (src ? <img src={src} alt={alt} className="block w-full" /> : null)}</Watch>
    </div>
  )
}

const readme = ({ store, markdown }: PageParts, addon: Addon) => {
  const render = markdown()
  if (!addon.readme) return null
  if (!render) return <div className="whitespace-pre-wrap text-sm text-neutral-200">{addon.readme}</div>
  return <div className="flex min-w-0 flex-col" ref={node => node?.replaceChildren(...render.nodes(addon.readme!, { image: picture(store, addon), size: 'reading' }))} />
}

const head = ({ kit, store }: PageParts, addon: Addon) => {
  const choice = store.choice.get()!
  const feature = choice.features.find(found => found.id === addon.id)
  const line = addonLine(choice, addon, feature)
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        <p className="text-neutral-400">{addon.summary}</p>
        {addon.source ? <p className="text-neutral-500">{`From ${addon.source.label}`}</p> : null}
        {line ? <p className="text-neutral-500">{line}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {working(kit, store, addon.id)}
        {addonControls(kit, store, choice, addon, feature)}
      </div>
    </div>
  )
}

const addonPage = (parts: PageParts, id: string) => {
  const state = derive(() => JSON.stringify(parts.store.choice.get() ?? null))
  return (
    <div className="flex flex-col gap-5">
      <Watch source={state}>
        {() => {
          const addon = parts.store.addon(id)
          const choice = parts.store.choice.get()
          if (!choice) return parts.kit.loadingState()
          if (!addon) return parts.kit.emptyState({ text: 'Add-on not found' })
          return (
            <div className="contents">
              {head(parts, addon)}
              {addon.fault && parts.kit.codeBlock({ danger: true, copy: () => addon.fault! }, addon.fault)}
              {extrasSection(parts.kit, parts.store, choice, addon)}
              {readme(parts, addon)}
            </div>
          )
        }}
      </Watch>
    </div>
  )
}

export { addonPage, type PageParts }
