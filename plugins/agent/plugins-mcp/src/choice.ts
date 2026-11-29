import type { Addon, AddonSource, Feature, FeatureChoice } from '@sand/features/contract'

type Fact = string | number | false | undefined

interface Lines {
  addons: Map<string, string>
  features: Map<string, string>
}

const switchOf = (on: boolean) => (on ? 'on' : 'off')

const line = (id: string, label: string, facts: Fact[], summary: string) => {
  const head = `- ${id} (${label}): ${facts.filter(Boolean).join(', ')}`
  return summary ? `${head} — ${summary}` : head
}

const addonLine = (addon: Addon, on: ReadonlySet<string>, added: ReadonlySet<string>) =>
  line(
    addon.id,
    addon.label,
    [
      addon.version ? `${addon.status} ${addon.version}` : addon.status,
      addon.status !== 'available' && switchOf(on.has(addon.id)),
      addon.update && `update ${addon.update} available`,
      addon.needsSand && `needs sand ${addon.needsSand}`,
      addon.parent && `part of ${addon.parent}`,
      addon.source && added.has(addon.source.id) && `from ${addon.source.id}`,
      addon.fault && `fault: ${addon.fault}`,
    ],
    addon.summary,
  )

const featureLine = (feature: Feature) =>
  line(feature.id, feature.label, [switchOf(feature.on), feature.needs.length && `needs ${feature.needs.join(', ')}`, feature.parent && `part of ${feature.parent}`], feature.summary)

const sourceLine = ({ id, label, removable, error }: AddonSource) => {
  const named = label === id ? id : `${id} (${label})`
  const origin = removable ? 'added by you' : "sand's own"
  return `- ${named}: ${origin}${error ? `, error: ${error}` : ''}`
}

const linesOf = ({ features, addons, sources }: FeatureChoice): Lines => {
  const on = new Set(features.filter(feature => feature.on).map(feature => feature.id))
  const added = new Set(sources.filter(source => source.removable).map(source => source.id))
  const addonLines = new Map(addons.map(addon => [addon.id, addonLine(addon, on, added)]))
  const others = features.filter(feature => feature.kind === 'feature' && !addonLines.has(feature.id))
  return { addons: addonLines, features: new Map(others.map(feature => [feature.id, featureLine(feature)])) }
}

const section = (title: string, rows: string[], empty: string) => (rows.length ? [`${title}:`, ...rows] : [empty]).join('\n')

const choiceText = (choice: FeatureChoice) => {
  const { addons, features } = linesOf(choice)
  return [
    section('Add-ons', [...addons.values()], 'No add-ons.'),
    section('Features', [...features.values()], 'No other features.'),
    section('Sources', choice.sources.map(sourceLine), 'No add-on sources.'),
  ].join('\n\n')
}

const changedText = (done: string, ids: string[], choice: FeatureChoice) => {
  const { addons, features } = linesOf(choice)
  const now = ids.flatMap(id => addons.get(id) ?? features.get(id) ?? [])
  return [`${done} ${ids.join(', ')}.`, ...now].join('\n')
}

export { changedText, choiceText }
