import { pcs, wire, type Pcs, type Wire } from '@sand/devices-contract'
import { Sig } from '@sand/reactive'
import { settings, type Settings, type SettingsPage } from '@sand/settings/contract'
import { kit, type Kit } from '@sand/ui-kit/contract'
import { agents, type ClientAgents } from '@sand/web-client/contract'
import { expect, spyOn, test } from 'bun:test'
import { createApp } from 'drydock'
import { flushSync } from 'react-dom'
import { mount } from '../../../ui/agents/views/test/mount'
import permissions from '../src/web'

test('leaving Permissions releases the loading subscription on every visit', async () => {
  const app = createApp()
  const pages: SettingsPage[] = []
  app.provide(settings, { page(page: SettingsPage) { pages.push(page); return () => {} } } as unknown as Settings)
  app.provide(kit, { loadingState: () => 'Loading permissions' } as unknown as Kit)
  app.provide(agents, {} as ClientAgents)
  app.provide(pcs, { list: () => [] } as unknown as Pcs)
  app.provide(wire, { ready: () => false, on: () => () => {} } as unknown as Wire)
  app.plugin(permissions)
  await app.settled()
  const body = await pages[0]!.body()
  const open = new Sig(false)
  const { When } = await import('@sand/web-client/web/contract')
  const host = mount(<When source={open}>{body}</When>)
  const subscribe = spyOn(Sig.prototype, 'sub')
  const unsubscribe = spyOn(Sig.prototype, 'unsub')
  try {
    for (let visit = 0; visit < 2; visit++) {
      flushSync(() => open.set(true))
      expect(host.textContent).toContain('Loading permissions')
      flushSync(() => open.set(false))
      expect(host.textContent).toBe('')
      const released = new Set(unsubscribe.mock.calls.map(([reader]) => reader))
      expect(subscribe.mock.calls.every(([reader]) => released.has(reader))).toBe(true)
    }
  } finally {
    subscribe.mockRestore()
    unsubscribe.mockRestore()
    await app.dispose()
  }
})
