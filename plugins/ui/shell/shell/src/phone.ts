import { derive, div, dynamicChild, effect, list, type Sig } from '@vaakx-dev/vrui'
import { screenKey } from './address'
import { phoneCard } from './aside'
import { asideCovers } from './cover'
import { dismissDrawer, scrim } from './drawer'
import { phoneFrame } from './frames'
import type { Frame } from './history'
import type { Model } from './model'
import { phoneSidebar } from './sidebar'

const keyOf = ({ route }: Frame) => screenKey(route)

const frameView = (model: Model) => (frame: Sig<Frame>) => {
  const key = keyOf(frame.get())
  const top = () => screenKey(model.current.get()) === key
  const leaving = derive(() => model.leaving.shown())
  return div(
    {
      'data-screen': key,
      class: () => ['absolute inset-0 isolate flex flex-col bg-neutral-900', model.safeEdges.get()],
      inert: () => !top(),
      style: {
        contain: 'layout style paint',
        zIndex: () => (top() ? '1' : '0'),
        transform: () => (top() && leaving.get() ? `translate3d(${model.leaving.visual() * 100}%, 0, 0)` : ''),
        transition: () => (top() ? model.leaving.transition('transform') : ''),
        willChange: () => (top() && leaving.get() ? 'transform' : ''),
        visibility: () => (top() || leaving.get() ? 'visible' : 'hidden'),
      },
    },
    dynamicChild(
      derive(() => frame.get().built),
      built => phoneFrame(model, built, () => frame.get().route),
    ),
  )
}

const blurInside = (node: HTMLElement) => {
  const active = document.activeElement
  if (active instanceof HTMLElement && node.contains(active)) active.blur()
}

export const phoneView = (model: Model) => {
  const frames = div({
    class: 'relative isolate flex min-h-0 min-w-0 flex-1 flex-col',
    style: { contain: 'layout style paint' },
  })
  effect(() => {
    if (model.covered.get() && !model.drawer.moving()) blurInside(frames)
  })
  const view = div(
    { class: 'relative flex min-h-0 min-w-0 flex-1 flex-col', style: { overflow: 'clip' } },
    list(model.frames, keyOf, frameView(model), frames),
    asideCovers(model),
    phoneCard(model),
    scrim(model),
    phoneSidebar(model),
  )
  dismissDrawer(model, view)
  return view
}
