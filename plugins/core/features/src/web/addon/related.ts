import type { Addon, FeatureChoice } from '../../contract'

const extrasOf = ({ addons }: FeatureChoice, id: string) => addons.filter(addon => addon.parent === id)

const isExtra = ({ addons }: FeatureChoice, addon: Addon) => addons.some(other => other.id === addon.parent)

const hostsOf = (choice: FeatureChoice, addons: Addon[]) => [...new Set(addons.map(addon => choice.addons.find(other => other.id === addon.parent) ?? addon))]

const extrasLine = (choice: FeatureChoice, id: string) => {
  const extras = extrasOf(choice, id)
  if (!extras.length) return ''
  const on = extras.filter(extra => choice.features.find(feature => feature.id === extra.id)?.on).length
  return `${on} of ${extras.length} extras on`
}

export { extrasLine, extrasOf, hostsOf, isExtra }
