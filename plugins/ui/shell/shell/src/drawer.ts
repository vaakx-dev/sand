import { div, effect, untrack } from '@vaakx-dev/vrui'
import type { Model } from './model'

const slides = (model: Model) => model.state.get() !== 'wide'

const edge = (model: Model) => (model.phone.get() ? '' : 'shadow-xl')

export const drawerLook = (model: Model) => (slides(model) ? [model.kit.layer.drawer, 'absolute inset-y-0 left-0', edge(model)] : 'relative')

export const drawerStyle = (model: Model) => ({
  transform: () => (slides(model) ? `translate3d(${(model.drawer.visual() - 1) * 100}%, 0, 0)` : ''),
  transition: () => (slides(model) ? model.drawer.transition('transform') : ''),
  willChange: () => (slides(model) ? 'transform' : ''),
  contain: () => (slides(model) ? 'layout style paint' : ''),
})

export const scrim = (model: Model) =>
  div({
    class: () => (slides(model) ? [model.kit.layer.drawer, 'absolute inset-0 bg-neutral-900/75', model.drawerOpen.get() ? '' : 'pointer-events-none'] : 'hidden'),
    style: {
      opacity: () => (slides(model) ? String(model.drawer.visual()) : ''),
      transition: () => (slides(model) ? model.drawer.transition('opacity') : ''),
      visibility: () => (slides(model) && !model.drawerShown.get() ? 'hidden' : ''),
      willChange: () => (slides(model) ? 'opacity' : ''),
      contain: 'strict',
    },
    onClick: () => model.setDrawer(false),
  })

export const dismissDrawer = (model: Model, view: HTMLElement) =>
  effect(() => {
    if (!model.drawerOpen.get()) return
    return untrack(() => model.kit.dismissible(view, () => model.setDrawer(false), { overlay: false }))
  })
