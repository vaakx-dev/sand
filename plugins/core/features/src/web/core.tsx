import { slot, reactView, Watch } from '@sand/web-client/web/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { derive } from '@sand/reactive'
import { row, tree } from './rows'
import type { FeatureStore } from './store'

const corePage = (kit: Kit, store: FeatureStore) => {
  const state = derive(() => JSON.stringify(store.choice.get() ?? null))
  return reactView(
    <div className="flex flex-col gap-6">
      <Watch source={state}>
        {() => {
          const choice = store.choice.get()
          if (!choice) return kit.loadingState()
          const { features, addons } = choice
          const addonIds = new Set(addons.map(addon => addon.id))
          const tops = features.filter(feature => feature.kind === 'feature' && !feature.parent && !addonIds.has(feature.id))
          return reactView(
            <div className="contents">
              {slot(kit.settingsSection({}, ...tops.flatMap(top => tree(features, top)).map(item => row(kit, store, choice, item))))}
              {slot(
                kit.settingsSection(
                  { title: 'Shared parts' },
                  ...features.filter(feature => feature.kind === 'capability').map(feature => row(kit, store, choice, { feature, depth: 0 })),
                ),
              )}
            </div>,
          )
        }}
      </Watch>
    </div>,
  )
}

export { corePage }
