import { sortedRegistry, type Registry } from '@sand/reactive'
import type { Kit } from '@sand/ui-kit/contract'
import { derive, sig, stored } from '@vaakx-dev/vrui'
import { screenKey } from './address'
import type { Aside, Fold, NavItem, Place, Route, RouteSpec, ShellSection } from './contract'
import { routeHistory } from './history'
import { layerStack } from './layer'
import { shellLayout } from './layout'
import { shellSlides } from './slides'

interface Placed {
  view: HTMLElement
  order: number
}

const PHONE_WIDTH = 600

const shellModel = (kit: Kit) => {
  const navs = sortedRegistry<NavItem>()
  const sections = sortedRegistry<ShellSection>()
  const routes = sortedRegistry<RouteSpec>()
  const asides = sortedRegistry<Aside>()
  const places: Record<Place, Registry<Placed>> = { overlay: sortedRegistry(), top: sortedRegistry() }
  const toggledFolds = stored<string[]>('sand.shell.toggled-groups', [])
  const openFolders = stored<Record<string, boolean>>('sand.shell.open-folders', {})

  const width = sig(window.innerWidth)
  const height = sig(window.innerHeight)
  const phone = derive(() => width.get() < PHONE_WIDTH)

  const layers = layerStack()
  const history = routeHistory({ kit, routes, phone, layers })
  const asidesOf = (route: Route) => asides.items.get().filter(spec => spec.shows(route))
  const shownAsides = derive(() => asidesOf(history.current.get()))
  const layout = shellLayout({ width, height, phone, current: history.current, screen: history.screen, shownAsides })
  const slides = shellSlides({ layers, width, phone, state: layout.state, shownAsides })
  const phoneCardFor = sig<{ id: string; route: string } | undefined>(undefined)
  const phoneCard = derive(() => {
    if (!phone.get()) return undefined
    const open = phoneCardFor.get()
    if (!open || open.route !== screenKey(history.current.get())) return undefined
    return shownAsides.get().find(spec => spec.kind === 'card' && spec.id === open.id)
  })

  const asideShown = (spec: Aside) => {
    if (!phone.get()) return layout.shownOnDesk(spec)
    return spec.kind === 'card' ? phoneCard.get()?.id === spec.id : slides.coverId.get() === spec.id
  }
  const showAside = (id: string, show: boolean) => {
    const spec = asides.items.get().find(found => found.id === id)
    if (!spec) return
    if (!phone.get()) return layout.showOnDesk(spec, show)
    if (spec.kind === 'card') {
      phoneCardFor.set(show ? { id: spec.id, route: screenKey(history.current.get()) } : undefined)
      return
    }
    if (show) phoneCardFor.set(undefined)
    slides.showCover(id, show)
  }
  const showChat = () => {
    phoneCardFor.set(undefined)
    slides.showChat()
  }

  return {
    kit,
    navs,
    sections,
    routes,
    asides,
    places,
    width,
    height,
    phone,
    ...history,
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
    asideShown,
    showAside,
    foldOpen: (key: string, fold: Fold) => toggledFolds.get().includes(key) !== (fold === 'open'),
    toggleFold: (key: string) => toggledFolds.update(keys => (keys.includes(key) ? keys.filter(other => other !== key) : [...keys, key])),
    folderOpen: (key: string) => openFolders.get()[key] !== false,
    toggleFolder: (key: string) => openFolders.update(all => ({ ...all, [key]: all[key] === false })),
  }
}

type Model = ReturnType<typeof shellModel>

export { shellModel, type Model, type Placed }
