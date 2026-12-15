import { keys } from '@sand/keys/contract'
import { derive, effect, lazyValues, owned, pulse, sig, untrack } from '@sand/reactive'
import { kit } from '@sand/ui-kit/contract'
import { shell } from '@sand/ui-shell/contract'
import { definePlugin } from 'drydock'
import { createElement } from 'react'
import { advanced, settings, settingsChange, type Settings, type SettingsBody } from './contract'
import { pageLoads } from './load'
import { listLabel, pageStore } from './pages'
import { settingsScreens } from './screen'

const kind = 'settings'
const advancedKey = 'sand.advanced'
const item = { id: 'advanced', label: 'Advanced controls', keywords: ['bot computer', 'monthly limit', 'expert'] }

export default definePlugin({
  name: 'settings',
  description: 'Settings: a sidebar item that opens the settings pages; their list takes over the sidebar while one is open',
  inject: { kit },
  apply(ctx) {
    const bodies = lazyValues<SettingsBody>(ctx)
    const store = pageStore({ report: error => ctx.report(error), forget: bodies.forget })
    const screens = settingsScreens(ctx)
    const loads = pageLoads(bodies, store)
    const found = pulse(ctx, [], [shell])
    const at = found.read(() => {
      const frame = ctx.get(shell)
      const route = frame?.current()
      return frame && route?.kind === kind ? { id: route.id, phone: frame.state() === 'phone' } : undefined
    })
    const current = owned(ctx, () =>
      derive(() => {
        const shown = at.get()
        if (!shown || (shown.phone && !shown.id)) return undefined
        return store.pick(shown.id)?.id
      }),
    )

    const host: Settings = {
      page: page => store.add(page),
      section: section => store.addSection(section),
      pages: () => store.pages.get(),
      open(id, item) {
        const page = id ? (store.find(id)?.id ?? id) : undefined
        if (page && item) store.target.set({ page, item })
        const frame = ctx.get(shell)
        const replace = frame?.requested().kind === kind && frame.state() !== 'phone'
        frame?.open({ kind, ...(page && { id: page }) }, { replace })
      },
      close() {
        if (at.get()) ctx.get(shell)?.back()
      },
      current: () => current.get(),
    }

    owned(ctx, () =>
      effect(() => {
        const id = current.get()
        untrack(() => {
          if (id) store.remember(id)
          ctx.emit(settingsChange, id)
        })
      }),
    )
    ctx.provide(settings, host)

    const on = sig(localStorage.getItem(advancedKey) === 'on')
    const set = (value: boolean) => {
      on.set(value)
      localStorage.setItem(advancedKey, value ? 'on' : 'off')
    }
    ctx.provide(advanced, { on: () => on.get(), set })
    ctx.effect(() => host.section({
      page: 'features-core',
      id: item.id,
      order: 10,
      items: [item],
      body: async () => {
        const { AdvancedRow } = await import('./advanced')
        return () => createElement(AdvancedRow, { item, on, set })
      },
    }))

    const searchField = () => [...document.querySelectorAll<HTMLInputElement>(`nav[aria-label="${listLabel}"] input`)].find(field => field.checkVisibility())
    ctx.watch(keys, found => found?.bind({ key: '/', when: () => Boolean(searchField()), run: () => searchField()?.focus() }))

    const dot = () => store.pages.get().some(page => page.dot?.())
    ctx.watch(shell, frame => {
      if (!frame) return
      const stops = [
        frame.nav({ id: 'settings', label: 'Settings', icon: 'gear', order: 100, place: 'foot', dot, to: { kind } }),
        frame.route({
          kind,
          render: route => screens.render(ctx.kit, { store, loads, shell: frame, choose: host.open }, route),
          prefetch: route => {
            screens.prefetch()
            loads.prefetch(store.shown(route.id, frame.state() === 'phone'))
          },
        }),
      ]
      return () => {
        for (const stop of stops) stop()
      }
    })
  },
})
