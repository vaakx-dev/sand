import { kit, type Kit } from '@sand/ui-kit/contract'
import { shell, type Shell, type Aside } from '@sand/ui-shell/contract'
import { expect, test } from 'bun:test'
import { createApp } from 'drydock'
import { inspector } from '../src/contract'
import plugin from '../src/web/index'

test('closed inspector eligibility does not evaluate contributed rows', async () => {
  const app = createApp()
  const asides: Aside[] = []
  app.provide(kit, {} as Kit)
  app.provide(shell, {
    subjectOf: route => route.id ? { session: route.id, device: 'pc' } : undefined,
    aside(spec) {
      asides.push(spec)
      return () => {}
    },
  } as Shell)
  app.plugin(plugin)
  await app.settled()
  try {
    let reads = 0
    app.get(inspector)!.row({
      id: 'extra', group: 'test', order: 1,
      shows: () => ++reads > 0,
      render: () => null,
    })
    const aside = asides.find(item => item.id === 'inspector')!
    expect(aside.shows({ kind: 'thread', id: 'one' })).toBe(true)
    expect(aside.shows({ kind: 'settings' })).toBe(false)
    expect(reads).toBe(0)
  } finally {
    await app.dispose()
  }
})
