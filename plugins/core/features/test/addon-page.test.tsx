import { sig } from '@sand/reactive'
import { testPage } from '@sand/reactive/test'
import type { Kit } from '@sand/ui-kit/contract'
import { expect, test } from 'bun:test'
import { act } from 'react'
import type { FeatureChoice } from '../src/contract'
import { addonPage } from '../src/web/addon/page'
import type { FeatureStore } from '../src/web/store'

test('an unavailable add-on stops loading only after the catalog arrives', async () => {
  await using page = testPage()
  const choice = sig<FeatureChoice | undefined>(undefined)
  const store = { choice, addon: () => undefined } as unknown as FeatureStore
  const kit = { loadingState: () => 'Loading', emptyState: ({ text }: { text: string }) => text } as unknown as Kit
  await page.render(addonPage({ kit, store, markdown: () => undefined }, 'retired'))
  expect(page.host.textContent).toBe('Loading')
  await act(async () => choice.set({ features: [], addons: [], sources: [] }))
  expect(page.host.textContent).toBe('Add-on not found')
})
