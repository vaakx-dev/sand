import { derive, effect, untrack, type Derive, type Sig } from '@sand/reactive'
import { Slide } from '@sand/ui'
import type { AnyAside, ShellState } from './contract'
import type { Layers } from './layer'
import { SIDE_WIDTH } from './layout'

type Axis = 'x' | 'y'

interface SlideParts {
  layers: Layers
  width: Sig<number>
  phone: Derive<boolean>
  state: Derive<ShellState>
  shownAsides: Derive<AnyAside[]>
  pendingCovers: Derive<AnyAside[]>
  loadingCover: Sig<string | undefined>
}

const extent = (open: boolean) => (open ? 1 : 0)

const axisOf = (spec: AnyAside): Axis => (spec.kind === 'drawer' ? 'y' : 'x')

const drawerSlide = ({ layers, width, phone, state }: SlideParts) => {
  const drawerOpen = derive(() => state.get() !== 'wide' && layers.inDrawer.get())
  const drawer = new Slide(extent(untrack(() => drawerOpen.get())))
  effect(() => {
    const target = extent(drawerOpen.get())
    untrack(() => drawer.aim(target))
  })
  return {
    drawer,
    drawerOpen,
    drawerShown: derive(() => drawer.shown()),
    drawerReach: derive(() => (phone.get() ? width.get() : SIDE_WIDTH)),
    setDrawer(open: boolean) {
      if (open === drawerOpen.get()) return
      if (open) layers.enterDrawer()
      else layers.leave()
    },
  }
}

const coverSlides = ({ layers, phone, shownAsides, pendingCovers, loadingCover }: SlideParts) => {
  const coverAsides = derive(() => {
    const shown = shownAsides.get().filter(spec => spec.kind !== 'card')
    const ids = new Set(shown.map(spec => spec.id))
    const pending = pendingCovers.get().filter(spec => !ids.has(spec.id))
    return pending.length ? [...shown, ...pending] : shown
  })
  const coverIds = derive(() => {
    if (!phone.get()) return []
    const ids = layers.coverIds.get()
    const loading = loadingCover.get()
    return loading && !ids.includes(loading) ? [...ids, loading] : ids
  })
  const coverId = derive(() => coverIds.get().at(-1))
  const coverStack = derive(() => coverIds.get().flatMap(id => coverAsides.get().filter(spec => spec.id === id)))
  const coverAside = derive(() => coverAsides.get().find(spec => spec.id === coverId.get()))

  const slides = new Map<string, Slide>()
  const shown = new Map<string, Derive<boolean>>()
  const coverSlide = (id: string) => {
    const found = slides.get(id)
    if (found) return found
    const made = new Slide(0)
    slides.set(id, made)
    return made
  }
  const coverShown = (id: string) => {
    const found = shown.get(id)
    if (found) return found
    const made = derive(() => coverSlide(id).shown())
    shown.set(id, made)
    return made
  }
  const sliding = (stack: AnyAside[]) => (spec: AnyAside) => !stack.includes(spec) && coverShown(spec.id).get()
  effect(() => {
    const ids = coverIds.get()
    untrack(() => {
      for (const id of ids) coverSlide(id)
      for (const [id, slide] of slides) slide.aim(extent(ids.includes(id)))
    })
  })

  const raiseCover = (id: string) => {
    const ids = coverIds.get()
    const at = ids.indexOf(id)
    layers.enterCovers(at < 0 ? [...ids, id] : ids.slice(0, at + 1))
  }
  const lowerCover = (id: string) => {
    const ids = coverIds.get()
    if (ids.at(-1) === id) layers.enterCovers(ids.slice(0, -1))
  }

  const rightPanel = derive(() => coverAsides.get().find(spec => spec.kind === 'panel'))

  return {
    coverId,
    coverAside,
    coverSlide,
    rightPanel,
    covers: derive(() => {
      const stack = coverStack.get()
      return [...stack, ...coverAsides.get().filter(sliding(stack))]
    }),
    showCover: (id: string, show: boolean) => (show ? raiseCover(id) : lowerCover(id)),
    showChat() {
      if (coverIds.get().length) layers.leave()
    },
  }
}

const shellSlides = (parts: SlideParts) => {
  const drawer = drawerSlide(parts)
  const covers = coverSlides(parts)
  return { ...drawer, ...covers, axisOf, covered: derive(() => drawer.drawerOpen.get() || Boolean(covers.coverAside.get())) }
}

export { shellSlides, type Axis }
