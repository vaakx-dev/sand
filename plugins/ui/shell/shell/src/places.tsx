import { useSignal } from '@sand/reactive'
import type { StageRoot } from '@sand/web/contract'
import type { ReactNode } from 'react'
import type { Place } from './contract'
import { registry, type Registry } from './registry'

export interface Placed {
  id: number
  view: ReactNode
  order: number
}

interface Standalone extends Placed {
  where: Place
}

function StandaloneViews({ views }: { views: Registry<Standalone> }) {
  return useSignal(views.items).map(({ id, where, view }) => (
    <div key={id} data-place={where} className="relative w-full max-h-96 shrink-0 overflow-auto">
      {view}
    </div>
  ))
}

function standalone(stage: StageRoot) {
  const views = registry<Standalone>()
  const unmount = stage.mount(<StandaloneViews views={views} />)
  let id = 0
  return (where: Place, view: ReactNode, order: number) => {
    const remove = views.add({ id: ++id, where, view, order })
    return () => {
      void remove()
      if (views.items.get().length) return
      unmount()
      stages.delete(stage)
    }
  }
}

const stages = new WeakMap<StageRoot, ReturnType<typeof standalone>>()

export function placeWithoutShell(stage: StageRoot, where: Place, view: ReactNode, order: number) {
  const add = stages.get(stage) ?? standalone(stage)
  stages.set(stage, add)
  return add(where, view, order)
}
