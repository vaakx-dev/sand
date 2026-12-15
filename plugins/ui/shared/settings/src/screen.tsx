import { derive, lazyValue, useComputed } from '@sand/reactive'
import type { Kit } from '@sand/ui-kit/contract'
import type { Route, Screen } from '@sand/ui-shell/contract'
import type { Context } from 'drydock'
import type { ScreenParts } from './body'

export const settingsScreens = (ctx: Context) => {
  const views = lazyValue(ctx, () => import('./body'))
  const useBody = () => useComputed(views.value)
  const render = (kit: Kit, parts: ScreenParts, route: () => Route): Screen => {
    const { store, loads, shell, choose } = parts
    const { kind, id } = route()
    const phone = derive(() => shell.state() === 'phone')
    const page = derive(() => store.shown(id, phone.get()))
    const parent = derive(() => store.pages.get().find(candidate => candidate.id === page.get()?.parent))
    const current = () => page.get()?.id

    function Nav() {
      const body = useBody()
      return body && <body.SettingsList kit={kit} parts={{ store, current, choose, prefetch: loads.prefetch, phone: false }} />
    }
    function Main() {
      const body = useBody()
      return body && <body.SettingsMain kit={kit} parts={parts} phone={phone} id={id} page={page} />
    }
    return {
      head: () => kit.barTitle(() => page.get()?.label ?? 'Settings'),
      ready: () => views.settled() && loads.ready(page.get()),
      back: () => {
        const found = parent.get()
        return found && { kind, id: found.id }
      },
      nav: {
        label: 'Settings',
        render: () => <Nav />,
      },
      main: () => <Main />,
    }
  }
  return { render, prefetch: views.prefetch }
}
