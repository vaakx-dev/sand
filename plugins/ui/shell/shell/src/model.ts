import { derive, effect, sig, stored, untrack } from '@sand/reactive'
import type { Kit } from '@sand/ui-kit/contract'
import type { SystemBars } from '@sand/web/contract'
import { createElement } from 'react'
import { screenKey } from './address'
import type { Aside, Fold, NavItem, Place, Route, RouteSpec, ShellSection } from './contract'
import { routeHistory } from './history'
import { layerStack } from './layer'
import { shellLayout } from './layout'
import type { Placed } from './places'
import { registry } from './registry'
import { shellSlides } from './slides'
import { keyboardArea } from './viewport'

interface ShellOptions {
  loadDeferred?: (group?: string | readonly string[]) => Promise<void>
  systemBars?: SystemBars
}

const PHONE_WIDTH = 600

const ROUTE_GROUPS: Record<string, string | readonly string[]> = {
  settings: ['settings', 'chat'],
  usage: 'usage',
  calendar: 'calendar',
}

const ASIDE_GROUPS: Record<string, string | readonly string[]> = {
  panel: ['panel', 'git'],
  inspector: ['inspector', 'chat', 'git'],
  terminal: 'panel',
  stash: 'chat',
}

type AsideToggle = Pick<Aside, 'id' | 'kind' | 'label' | 'icon' | 'order'>

const DEFERRED_ASIDES: readonly AsideToggle[] = [
  { id: 'inspector', kind: 'card', label: 'Details', icon: 'info', order: 10 },
  { id: 'panel', kind: 'panel', label: 'Side panel', icon: 'panel', order: 20 },
]

const deferredCover = (spec: AsideToggle): Aside => ({
  ...spec,
  shows: () => true,
  render: () =>
    createElement(
      'div',
      { className: 'flex min-h-0 flex-1 items-center justify-center' },
      createElement('div', {
        className: 'h-5 w-5 animate-spin rounded-full border-2 border-neutral-600 border-t-neutral-200',
        role: 'status',
        'aria-label': 'Loading',
      }),
    ),
})

function stableAsides<T extends AsideToggle>(read: () => T[]) {
  let previous: T[] = []
  return derive(() => {
    const next = read()
    if (previous.length !== next.length || next.some((spec, index) => spec !== previous[index])) previous = next
    return previous
  })
}

const shellModel = (kit: Kit, { loadDeferred = () => Promise.resolve(), systemBars }: ShellOptions = {}) => {
  const navs = registry<NavItem>()
  const sections = registry<ShellSection>()
  const routes = registry<RouteSpec>()
  const asides = registry<Aside>()
  const places: Record<Place, ReturnType<typeof registry<Placed>>> = { overlay: registry(), top: registry() }
  const toggledFolds = stored<string[]>('sand.shell.toggled-groups', [])
  const openFolders = stored<Record<string, boolean>>('sand.shell.open-folders', {})
  const deferredCovers = new Map(DEFERRED_ASIDES.filter(spec => spec.kind !== 'card').map(spec => [spec.id, deferredCover(spec)]))

  const keyboard = keyboardArea()
  const safeEdges = derive(() => ['px-safe', places.top.items.get().length ? '' : 'pt-safe', keyboard.get() ? '' : 'pb-safe'].filter(Boolean).join(' '))
  const width = sig(window.innerWidth)
  const height = sig(window.innerHeight)
  const phone = derive(() => width.get() < PHONE_WIDTH)

  const layers = layerStack()
  const history = routeHistory({ kit, routes, phone, layers })
  const asidesOf = (route: Route) => asides.items.get().filter(spec => spec.shows(route))
  const pendingAsidesOf = (route: Route) => {
    if (!history.subjectOf(route)) return []
    const registered = new Set(asides.items.get().map(spec => spec.id))
    return DEFERRED_ASIDES.filter(spec => !registered.has(spec.id))
  }
  const toggleAsidesOf = (route: Route): AsideToggle[] => {
    const shown: AsideToggle[] = asidesOf(route)
    const pending = pendingAsidesOf(route)
    return pending.length ? [...shown, ...pending].toSorted((left, right) => (left.order ?? 0) - (right.order ?? 0)) : shown
  }
  const shownAsides = stableAsides(() => asidesOf(history.current.get()))
  const pendingCovers = derive(() => pendingAsidesOf(history.current.get()).flatMap(spec => deferredCovers.get(spec.id) ?? []))
  const toggleAsides = stableAsides(() => toggleAsidesOf(history.current.get()))
  const loadingCover = sig<string | undefined>(undefined)
  const hasPendingCard = derive(() => pendingAsidesOf(history.current.get()).some(spec => spec.kind === 'card'))
  const layout = shellLayout({ width, height, phone, current: history.current, screen: history.screen, shownAsides, hasPendingCard })
  const slides = shellSlides({ layers, width, phone, state: layout.state, shownAsides, pendingCovers, loadingCover })
  const phoneCardFor = sig<{ id: string; route: string } | undefined>(undefined)
  const phoneCard = derive(() => {
    if (!phone.get()) return undefined
    const open = phoneCardFor.get()
    if (!open || open.route !== screenKey(history.current.get())) return undefined
    return shownAsides.get().find(spec => spec.kind === 'card' && spec.id === open.id)
  })

  let pendingRequest = 0
  const cancelLoadingCover = () => {
    pendingRequest += 1
    loadingCover.set(undefined)
  }
  effect(() => {
    history.current.get()
    slides.drawerOpen.get()
    untrack(cancelLoadingCover)
  })

  const asideShown = (spec: Pick<Aside, 'id' | 'kind'>) => {
    if (!phone.get()) return layout.shownOnDesk(spec)
    return spec.kind === 'card' ? phoneCard.get()?.id === spec.id : slides.coverId.get() === spec.id
  }
  const preloadAside = (id: string) => {
    if (asides.items.get().some(found => found.id === id)) return
    const group = ASIDE_GROUPS[id]
    if (group) void loadDeferred(group)
  }
  const showAsideNow = (id: string, show: boolean) => {
    const spec = asides.items.get().find(found => found.id === id)
    if (!spec) return false
    if (!phone.get()) {
      layout.showOnDesk(spec, show)
      return true
    }
    if (spec.kind === 'card') {
      phoneCardFor.set(show ? { id: spec.id, route: screenKey(history.current.get()) } : undefined)
      return true
    }
    if (show) phoneCardFor.set(undefined)
    slides.showCover(id, show)
    return true
  }
  const showAside = (id: string, show: boolean) => {
    if (!show) {
      if (loadingCover.get() === id) cancelLoadingCover()
      showAsideNow(id, false)
      return
    }
    if (showAsideNow(id, true)) {
      cancelLoadingCover()
      return
    }
    const request = ++pendingRequest
    const routeKey = screenKey(history.current.get())
    if (phone.get() && deferredCovers.has(id)) {
      phoneCardFor.set(undefined)
      loadingCover.set(id)
    }
    void loadDeferred(ASIDE_GROUPS[id]).then(() => {
      if (pendingRequest !== request) return
      loadingCover.set(undefined)
      if (screenKey(history.current.get()) !== routeKey) return
      showAsideNow(id, true)
    })
  }
  const open = (route: Route, replace = false) => {
    const group = ROUTE_GROUPS[route.kind]
    if (!routes.items.get().some(spec => spec.kind === route.kind)) {
      void loadDeferred(group).then(() => history.open(route, replace))
      return
    }
    if (group) void loadDeferred(group)
    history.open(route, replace)
  }
  const prefetch = (route: Route) => {
    const group = ROUTE_GROUPS[route.kind]
    if (group) void loadDeferred(group)
    history.prefetch(route)
  }
  const showChat = () => {
    cancelLoadingCover()
    phoneCardFor.set(undefined)
    slides.showChat()
  }

  return {
    kit,
    systemBars,
    keyboard,
    safeEdges,
    navs,
    sections,
    routes,
    asides,
    places,
    width,
    height,
    phone,
    ...history,
    open,
    prefetch,
    ...layout,
    ...slides,
    phoneCard,
    covered: derive(() => slides.covered.get() || Boolean(phoneCard.get())),
    showChat,
    sheetsShown: layers.sheetsShown,
    showSheet: layers.showSheet,
    closeSheet: layers.closeSheet,
    dismissSheet: layers.dismissSheet,
    shownAsides,
    asidesOf,
    toggleAsides,
    toggleAsidesOf,
    asideShown,
    preloadAside,
    showAside,
    foldOpen: (key: string, fold: Fold) => toggledFolds.get().includes(key) !== (fold === 'open'),
    toggleFold: (key: string) => toggledFolds.update(keys => (keys.includes(key) ? keys.filter(other => other !== key) : [...keys, key])),
    folderOpen: (key: string) => openFolders.get()[key] !== false,
    toggleFolder: (key: string) => openFolders.update(all => ({ ...all, [key]: all[key] === false })),
  }
}

type Model = ReturnType<typeof shellModel>

export { shellModel, type AsideToggle, type Model }
