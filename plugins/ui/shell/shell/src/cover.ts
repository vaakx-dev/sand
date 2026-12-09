import { derive, div, dynamicChild, list, type Sig } from '@vaakx-dev/vrui'
import { asideScreen } from './aside'
import type { Aside } from './contract'
import type { Model } from './model'
import type { Axis } from './slides'
import { syncBarSurface } from './viewport'

const along = (axis: Axis, pct: number) => (axis === 'y' ? `translate3d(0, ${pct}%, 0)` : `translate3d(${pct}%, 0, 0)`)

const coverView = (model: Model) => (spec: Sig<Aside>) => {
  const { id } = spec.get()
  const slide = model.coverSlide(id)
  const barsActive = derive(() => model.phone.get() && model.coverAside.get()?.id === id && !slide.moving())
  return div(
    {
      class: () => ['absolute inset-0 flex flex-col bg-neutral-950', model.safeEdges.get()],
      style: {
        overflow: 'clip',
        contain: 'layout style paint',
        willChange: 'transform',
        transform: () => along(model.axisOf(spec.get()), (1 - slide.visual()) * 100),
        transition: () => slide.transition('transform'),
      },
      inert: () => model.coverAside.get()?.id !== id,
      onMount: node => syncBarSurface(model.systemBars, () => barsActive.get(), node),
    },
    dynamicChild(spec, current => asideScreen(model, current)),
  )
}

export const asideCovers = (model: Model) => list(model.covers, spec => spec.id, coverView(model), div({ class: 'contents' }))
