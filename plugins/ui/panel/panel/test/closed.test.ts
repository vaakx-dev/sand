import { featureState } from '@sand/features/contract'
import { markdown, type Markdown } from '@sand/markdown/contract'
import { savedFolders, type ClientSavedFolders } from '@sand/web-client/contract'
import { kit, type Kit } from '@sand/ui-kit/contract'
import { shell, type Shell, type Aside } from '@sand/ui-shell/contract'
import { wire, type Wire } from '@sand/devices-contract'
import { expect, test } from 'bun:test'
import { createApp } from 'drydock'
import { panel } from '../src/contract'
import plugin from '../src/index'

test('closed panel eligibility does not evaluate contributed tabs', async () => {
  const app = createApp()
  const asides: Aside[] = []
  app.provide(kit, {} as Kit)
  app.provide(shell, {
    subjectOf: route => route.id ? { session: route.id, device: 'pc', draft: route.kind === 'draft' } : undefined,
    aside(spec) {
      asides.push(spec)
      return () => {}
    },
  } as Shell)
  app.provide(wire, { ready: () => false, hello: () => undefined, on: () => () => {} } as unknown as Wire)
  app.plugin(plugin)
  await app.settled()
  try {
    let reads = 0
    app.get(panel)!.tab({
      id: 'extra', label: 'Extra', icon: 'plus', order: 1,
      shows: () => ++reads > 0,
      render: () => null,
    })
    const aside = asides.find(item => item.id === 'panel')!
    expect(aside.shows({ kind: 'thread', id: 'one' })).toBe(true)
    expect(aside.shows({ kind: 'draft', id: 'new' })).toBe(false)
    expect(aside.shows({ kind: 'settings' })).toBe(false)
    app.provide(featureState, { on: id => id === 'logbook' })
    app.provide(markdown, {} as Markdown)
    app.provide(savedFolders, {} as ClientSavedFolders)
    await app.settled()
    expect(aside.shows({ kind: 'draft', id: 'new' })).toBe(true)
    expect(reads).toBe(0)
  } finally {
    await app.dispose()
  }
})
