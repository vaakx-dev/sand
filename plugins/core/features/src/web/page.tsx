import { When, slot, reactView, Watch } from '@sand/web-client/web/contract'
import { settingMark } from '@sand/settings/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { derive, media } from '@sand/reactive'
import type { Addon, FeatureChoice } from '../contract'
import { addonCard, coverFile } from './addon/card'
import { addonControls, addonLine } from './addon/controls'
import { extrasLine, hostsOf, isExtra } from './addon/related'
import { availableItem, coreItem } from './items'
import { row, tree, working } from './rows'
import { searchAddons } from './search'
import { sourcesSection } from './sources'
import type { FeatureStore } from './store'

interface AddonLinks {
  open(id: string): void
  core(): void
}

interface Shown {
  kit: Kit
  store: FeatureStore
  links: AddonLinks
  choice: FeatureChoice
}

const installedRows = ({ kit, store, links, choice }: Shown, addon: Addon, own: FeatureChoice['features']) => {
  const feature = choice.features.find(found => found.id === addon.id)
  const line = [addonLine(choice, addon, feature), extrasLine(choice, addon.id)].filter(Boolean).join(' · ')
  const head = kit.settingsRow(
    { title: addon.label, detail: line, onOpen: () => links.open(addon.id) },
    working(kit, store, addon.id),
    ...addonControls(kit, store, choice, addon, feature),
  )
  const children = feature
    ? tree(own, feature)
        .slice(1)
        .map(item => row(kit, store, choice, item))
    : []
  return [head, ...children]
}

const unreachable = ({ sources }: FeatureChoice) => {
  const failed = sources.filter(source => source.error).map(source => source.label)
  return failed.length ? `Can't reach ${failed.join(' and ')}` : undefined
}

const picturedFirst = (addons: Addon[]) => addons.toSorted((a, b) => Number(!coverFile(a)) - Number(!coverFile(b)))

const cards = ({ kit, store, links }: Shown, available: Addon[]) => {
  const wide = media('(min-width: 640px)')
  return reactView(
    <Watch source={wide}>
      {large => (
        <div className={large ? 'grid gap-3 grid-cols-2' : 'grid gap-3 grid-cols-1'}>
          {slot(picturedFirst(available).map(addon => addonCard(kit, store, addon, links.open)))}
        </div>
      )}
    </Watch>,
  )
}

const addonSections = (shown: Shown, found: Addon[], note: string | undefined) => {
  const { settingsSection } = shown.kit
  const addons = hostsOf(shown.choice, found)
  const extraIds = new Set(shown.choice.addons.filter(addon => isExtra(shown.choice, addon)).map(addon => addon.id))
  const own = shown.choice.features.filter(feature => !extraIds.has(feature.id))
  const installed = addons.filter(addon => addon.status !== 'available')
  const available = addons.filter(addon => addon.status === 'available')
  return [
    installed.length ? settingsSection({ title: 'Installed' }, ...installed.flatMap(addon => installedRows(shown, addon, own))) : null,
    available.length || note
      ? settingsSection({ ...settingMark(availableItem.id), title: 'Available', note }, available.length ? cards(shown, available) : null)
      : null,
  ]
}

const searchResults = (shown: Shown, query: string) => {
  const found = searchAddons(shown.choice.addons, query)
  if (!found.length) return [shown.kit.emptyState({ text: `No add-ons match “${query.trim()}”.` })]
  return addonSections(shown, found, undefined)
}

const everything = (shown: Shown) => {
  const { kit, store, links, choice } = shown
  return [
    ...addonSections(shown, choice.addons, unreachable(choice)),
    sourcesSection(kit, store, choice.sources),
    kit.settingsSection({}, kit.settingsRow({ ...settingMark(coreItem.id), title: coreItem.label, onOpen: links.core })),
  ]
}

const featuresPage = (kit: Kit, store: FeatureStore, links: AddonLinks) => {
  const state = derive(() => JSON.stringify([store.choice.get() ?? null, store.query.get().trim()]))
  return reactView(
    <div className="flex flex-col gap-6">
      <div className="flex">{slot(kit.searchField({ placeholder: 'Search add-ons', 'aria-label': 'Search add-ons', bindValue: store.query }))}</div>
      <When source={() => Boolean(store.error.get())}>{() => kit.errorText(() => store.error.get())}</When>
      <Watch source={state}>
        {() => {
          const choice = store.choice.get()
          if (!choice) return kit.loadingState()
          const shown = { kit, store, links, choice }
          const query = store.query.get()
          return reactView(<div className="contents">{slot(query.trim() ? searchResults(shown, query) : everything(shown))}</div>)
        }}
      </Watch>
    </div>,
  )
}

export { featuresPage, type AddonLinks }
