import { androidApp } from '@sand/devices-contract'
import { owned } from '@sand/reactive'
import { kit } from '@sand/ui-kit/contract'
import { deferredExtensions, systemBars } from '@sand/web/contract'
import { onAddressChange } from '@sand/web-client/contract'
import { byId, div, dynamicChild, effect, list, mount, resizeObserver, untrack } from '@vaakx-dev/vrui'
import { definePlugin } from 'drydock'
import { routeLink } from './address'
import { shell, shellChange, type Shell } from './contract'
import { deskView } from './desk'
import { swipeGesture } from './integrations/touch'
import { shellModel, type Model, type Placed } from './model'
import { sheetHost } from './sheet'
import { phoneView } from './phone'
import { singleRow } from './rows'
import { edgeSwipe } from './swipes'
import { fitArea } from './viewport'
import type { Registry } from './registry'

const DESKTOP_GROUPS = ['workspace', 'calendar', 'git', 'chat', 'panel', 'inspector'] as const
const DRAWER_GROUPS = ['workspace', 'calendar', 'git'] as const

const placed = (places: Registry<Placed>, into: HTMLElement) =>
  list(
    places.items,
    entry => entry.view,
    entry => entry.get().view,
    into,
  )

const shellView = (model: Model) =>
  div(
    {
      'data-part': 'app',
      class: () => ['absolute inset-0 flex flex-col bg-neutral-900', model.phone.get() ? '' : 'px-safe pt-safe pb-safe'],
      style: () => ({ overflow: 'clip', ...fitArea(model.keyboard.get()) }),
      onMount: node => {
        resizeObserver(node, ([entry]) => {
          if (!entry) return
          model.width.set(entry.contentRect.width)
          model.height.set(entry.contentRect.height)
        })
      },
    },
    placed(
      model.places.top,
      div({
        class: 'flex shrink-0 flex-col gap-2 px-3 pt-2',
        style: () =>
          model.phone.get()
            ? {
                paddingTop: 'calc(0.5rem + env(safe-area-inset-top))',
                paddingLeft: 'calc(0.75rem + env(safe-area-inset-left))',
                paddingRight: 'calc(0.75rem + env(safe-area-inset-right))',
              }
            : null,
        hidden: () => !model.places.top.items.get().length,
      }),
    ),
    dynamicChild(model.phone, phone => (phone ? phoneView(model) : deskView(model))),
    sheetHost(model),
    placed(model.places.overlay, div({ class: 'contents' })),
  )

export default definePlugin({
  name: 'shell',
  description: "The app's frame: sidebar, screens and their routes, phone covers and sheets",
  inject: { kit },
  apply(ctx) {
    const loadDeferred = (group?: string | readonly string[]) => ctx.get(deferredExtensions)?.load(group) ?? Promise.resolve()
    const model = owned(ctx, () => shellModel(ctx.kit, { loadDeferred, systemBars: ctx.get(systemBars) }))

    owned(ctx, () => {
      effect(() => {
        if (!model.phone.get()) void loadDeferred(DESKTOP_GROUPS)
        else if (model.drawerOpen.get() && !model.drawer.moving()) void loadDeferred(DRAWER_GROUPS)
      })
      effect(() => {
        const alive = model.alive.get()
        untrack(() => model.screens.keep(alive))
      })
      effect(() => {
        const state = model.state.get()
        const route = model.current.get()
        untrack(() => ctx.emit(shellChange, state, route))
      })
      swipeGesture(ctx.kit, way => edgeSwipe(model, way))
    })
    ctx.effect(() => onAddressChange(() => model.follow()))
    ctx.watch(androidApp, app => app?.onBack(ctx.kit.closeTopLayer))
    ctx.effect(() => mount(byId('stage'), owned(ctx, () => shellView(model))))
    ctx.effect(() => () => model.screens.clear())

    const host: Shell = {
      nav: item => model.navs.add(item),
      section: section => model.sections.add(section),
      route: spec => model.routes.add(spec),
      open: (route, options) => model.open(route, options?.replace),
      land: options => model.land(options?.forget),
      link: routeLink,
      back: () => model.back(),
      current: () => model.current.get(),
      requested: () => model.requested.get(),
      state: () => model.state.get(),
      sheet(spec) {
        model.showSheet(spec)
        return { close: () => model.closeSheet(spec) }
      },
      aside: spec => model.asides.add(spec),
      showAside: (id, open) => model.showAside(id, open),
      showChat: () => model.showChat(),
      asideOpen(id) {
        const spec = model.asides.items.get().find(found => found.id === id)
        return spec ? model.asideShown(spec) : false
      },
      subject: source => model.addSubject(source),
      subjectOf: route => model.subjectOf(route),
      row: row => singleRow(model, row),
      mount: (where, view, order = 0) => model.places[where].add({ view, order }),
      swipe: way => edgeSwipe(model, way),
    }
    ctx.provide(shell, host)
  },
})
