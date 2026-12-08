import { derive, div, dynamicChild, list, type Sig } from '@vaakx-dev/vrui'
import { asideScreen } from './aside'
import type { Aside } from './contract'
import type { Model } from './model'
import type { Axis } from './slides'
import { syncBarSurface } from './viewport'

const along = (axis: Axis, length: string) => (axis === 'y' ? `0 ${length}` : `${length} 0`)

const offset = (model: Model, spec: Aside) => ({ translate: along(model.axisOf(spec), `${(1 - model.coverSlide(spec.id).at()) * 100}%`) })

const coverView = (model: Model) => (spec: Sig<Aside>) => {
  const { id } = spec.get()
  const barsActive = derive(() => model.phone.get() && model.coverSlide(id).at() >= 0.5)
  return div(
    {
      class: () => ['absolute inset-0 flex flex-col bg-neutral-950', model.safeEdges.get()],
      style: () => ({ overflow: 'clip', ...offset(model, spec.get()) }),
      inert: () => model.coverAside.get()?.id !== id,
      onMount: node => syncBarSurface(model.systemBars, () => barsActive.get(), node),
    },
    dynamicChild(spec, current => asideScreen(model, current)),
  )
}

export const asideCovers = (model: Model) => list(model.covers, spec => spec.id, coverView(model), div({ class: 'contents' }))
