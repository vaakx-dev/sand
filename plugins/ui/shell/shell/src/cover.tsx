import { derive, effect, useComputed, useSignal } from '@sand/reactive'
import { useSandTheme } from '@sand/ui'
import { useEffect, useRef } from 'react'
import { AsideScreen } from './aside'
import type { AnyAside } from './contract'
import type { Model } from './model'
import type { Axis } from './slides'
import { syncBarSurface } from './viewport'

const along = (axis: Axis, pct: number) => (axis === 'y' ? `translate3d(0, ${pct}%, 0)` : `translate3d(${pct}%, 0, 0)`)

function CoverItem({ model, spec }: { model: Model; spec: AnyAside }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const { tokens } = useSandTheme()
  const safeEdges = useSignal(model.safeEdges)
  const isInert = useComputed(() => model.coverAside.get()?.id !== spec.id)

  useEffect(() => {
    const node = ref.current
    if (!node) return
    const slide = model.coverSlide(spec.id)
    const axis = model.axisOf(spec)
    const barsActive = derive(() => model.phone.get() && model.coverAside.get()?.id === spec.id && !slide.moving())
    const stopTransform = effect(() => {
      node.style.transform = along(axis, (1 - slide.visual()) * 100)
      node.style.transition = slide.transition('transform')
    })
    const stopBars = syncBarSurface(model.systemBars, () => barsActive.get(), node)
    return () => {
      stopTransform()
      stopBars?.()
    }
  }, [model, spec])

  useEffect(() => {
    const node = ref.current
    if (!node) return
    node.inert = isInert
  }, [isInert])

  return (
    <div
      ref={ref}
      className={safeEdges}
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: tokens.backgroundStrong,
        overflow: 'clip',
        contain: 'layout style paint',
        willChange: 'transform',
      }}
    >
      <AsideScreen model={model} spec={spec} />
    </div>
  )
}

export function AsideCovers({ model }: { model: Model }) {
  const covers = useSignal(model.covers)

  return (
    <div style={{ display: 'contents' }}>
      {covers.map(spec => (
        <CoverItem key={spec.id} model={model} spec={spec} />
      ))}
    </div>
  )
}
