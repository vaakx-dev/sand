import type { Addon, Feature, FeatureChoice } from '@sand/features/contract'
import { expect, test } from 'bun:test'
import { changedText, choiceText } from '../src/plugins/choice'

const addon = (fields: Partial<Addon> & Pick<Addon, 'id' | 'label' | 'status'>): Addon => ({ summary: '', readme: '# Long page\n\nAll about it.', pictures: ['shot.png'], ...fields })

const feature = (fields: Partial<Feature> & Pick<Feature, 'id' | 'label' | 'on'>): Feature => ({
  kind: 'feature',
  summary: '',
  needs: [],
  uses: [],
  addon: false,
  chosen: fields.on,
  usedBy: [],
  ...fields,
})

const choice: FeatureChoice = {
  addons: [
    addon({ id: 'garden', label: 'Garden', status: 'installed', version: '1.2.0', update: '1.3.0', summary: 'Plans planting', source: { id: 'grower/tools', label: 'grower/tools' } }),
    addon({ id: 'weather', label: 'Weather', status: 'available', summary: 'Shows the forecast' }),
  ],
  features: [
    feature({ id: 'garden', label: 'Garden', on: true, addon: true }),
    feature({ id: 'voice', label: 'Voice', on: false, needs: ['audio'], summary: 'Talk to sand' }),
    feature({ id: 'audio', label: 'Audio', on: false, kind: 'capability' }),
  ],
  sources: [
    { id: 'example/sand', label: 'example/sand', removable: false },
    { id: 'grower/tools', label: 'grower/tools', removable: true, error: 'catalog not found' },
  ],
}

test('addon list shows add-ons, other features and sources one per line, without their pages', () => {
  expect(choiceText(choice)).toBe(
    [
      'Add-ons:',
      '- garden (Garden): installed 1.2.0, on, update 1.3.0 available, from grower/tools — Plans planting',
      '- weather (Weather): available — Shows the forecast',
      '',
      'Features:',
      '- voice (Voice): off, needs audio — Talk to sand',
      '',
      'Sources:',
      "- example/sand: sand's own",
      '- grower/tools: added by you, error: catalog not found',
    ].join('\n'),
  )
})

test('a change names what it touched and shows only those as they are now', () => {
  expect(changedText('Changed', ['voice'], choice)).toBe('Changed voice.\n- voice (Voice): off, needs audio — Talk to sand')
})
