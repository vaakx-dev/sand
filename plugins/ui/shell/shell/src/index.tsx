import { androidApp } from '@sand/devices-contract'
import { effect, owned, resizeObserver, untrack, useSignal } from '@sand/reactive'
import { HybridNode, closeTopLayer, mountReact, useSandTheme } from '@sand/ui'
import { kit } from '@sand/ui-kit/contract'
import { deferredExtensions, stageRoot, systemBars } from '@sand/web/contract'
import { onAddressChange } from '@sand/web-client/contract'
import { definePlugin } from 'drydock'
import { useEffect, useRef } from 'react'
import { routeLink } from './address'
import { shell, shellChange, type Shell } from './contract'
import { DeskView } from './desk'
import { swipeGesture } from './integrations/touch'
import { shellModel, type Model } from './model'
import { PhoneView } from './phone'
import { singleRow } from './rows'
import { SheetHost } from './sheet'
import { edgeSwipe } from './swipes'
import { createTooltips, TooltipOverlay } from './tooltips'

const DESKTOP_GROUPS = ['workspace', 'calendar', 'git', 'chat', 'panel', 'inspector'] as const
const DRAWER_GROUPS = ['workspace', 'calendar', 'git'] as const

function ShellApp({ model, tip }: { model: Model; tip: ReturnType<typeof createTooltips> }) {
  const appRef = useRef<HTMLDivElement | null>(null)
  const { tokens } = useSandTheme()
  const phone = useSignal(model.phone)
  const keyboard = useSignal(model.keyboard)
  const topPlaces = useSignal(model.places.top.items)
  const overlayPlaces = useSignal(model.places.overlay.items)

  useEffect(() => {
    const node = appRef.current
    if (!node) return
    const ro = resizeObserver(node, ([entry]) => {
      if (!entry) return
      model.width.set(entry.contentRect.width)
      model.height.set(entry.contentRect.height)
    })
    return () => ro?.disconnect()
  }, [model])

  return (
    <div
      ref={appRef}
      data-part="app"
      className={phone ? undefined : 'px-safe pt-safe pb-safe'}
      style={{
        position: 'absolute',
        top: keyboard ? keyboard.top : 0,
        right: 0,
        bottom: keyboard ? 'auto' : 0,
        left: 0,
        height: keyboard ? keyboard.height : undefined,
        paddingBottom: keyboard ? 0 : undefined,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: tokens.background,
        overflow: 'clip',
      }}
    >
      <div
        hidden={topPlaces.length === 0}
        style={{
          display: topPlaces.length === 0 ? 'none' : 'flex',
          flexShrink: 0,
          flexDirection: 'column',
          gap: 8,
          paddingTop: phone ? 'calc(0.5rem + env(safe-area-inset-top))' : 8,
          paddingLeft: phone ? 'calc(0.75rem + env(safe-area-inset-left))' : 12,
          paddingRight: phone ? 'calc(0.75rem + env(safe-area-inset-right))' : 12,
        }}
      >
        {topPlaces.map((entry, index) => (
          <HybridNode key={index} value={entry.view} />
        ))}
      </div>
      {phone ? <PhoneView model={model} /> : <DeskView model={model} />}
      <SheetHost model={model} />
      <TooltipOverlay tip={tip} />
      <div style={{ display: 'contents' }}>
        {overlayPlaces.map((entry, index) => (
          <HybridNode key={index} value={entry.view} />
        ))}
      </div>
    </div>
  )
}

export default definePlugin({
  name: 'shell',
  description: "The app's frame: sidebar, screens and their routes, phone covers and sheets",
  inject: { kit },
  apply(ctx) {
    const loadDeferred = (group?: string | readonly string[]) => ctx.get(deferredExtensions)?.load(group) ?? Promise.resolve()
    const model = owned(ctx, () => shellModel(ctx.kit, { loadDeferred, systemBars: ctx.get(systemBars) }))
    const tip = owned(ctx, () => createTooltips())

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
    ctx.watch(androidApp, app =>
      app?.onBack(() => {
        if (closeTopLayer()) return true
        return ctx.kit.closeTopLayer()
      }),
    )
    ctx.effect(() => {
      const stage = ctx.get(stageRoot)
      if (stage) return stage.mount(<ShellApp model={model} tip={tip} />)
      const target = document.getElementById('stage') ?? document.body
      return mountReact(<ShellApp model={model} tip={tip} />, target)
    })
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
