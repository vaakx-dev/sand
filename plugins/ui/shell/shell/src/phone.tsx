import { collectScope, effect, untrack, useComputed, useSignal } from '@sand/reactive'
import { useSandTheme } from '@sand/ui'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { screenKey } from './address'
import { PhoneCard } from './aside'
import { AsideCovers } from './cover'
import { Scrim, useDismissDrawer } from './drawer'
import { PhoneFrame } from './frames'
import type { Frame } from './history'
import type { Model } from './model'
import { PhoneSidebar } from './sidebar'

const blurInside = (node: HTMLElement) => {
  const active = document.activeElement
  if (active instanceof HTMLElement && node.contains(active)) active.blur()
}

function PhoneFrameItem({ model, frame }: { model: Model; frame: Frame }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const { tokens } = useSandTheme()
  const key = screenKey(frame.route)
  const safeEdges = useSignal(model.safeEdges)
  const isTop = useComputed(() => screenKey(model.current.get()) === key)

  useEffect(() => {
    const node = ref.current
    if (!node) return
    node.inert = !isTop
  }, [isTop])

  useEffect(() => {
    const node = ref.current
    if (!node) return
    return effect(() => {
      const top = screenKey(model.current.get()) === key
      const leaving = model.leaving.shown()
      node.style.zIndex = top ? '1' : '0'
      node.style.transform = top && leaving ? `translate3d(${model.leaving.visual() * 100}%, 0, 0)` : ''
      node.style.transition = top ? model.leaving.transition('transform') : ''
      node.style.willChange = top && leaving ? 'transform' : ''
      node.style.visibility = top || leaving ? 'visible' : 'hidden'
    })
  }, [model, key])

  return (
    <div
      ref={ref}
      data-screen={key}
      className={safeEdges}
      style={{
        position: 'absolute',
        inset: 0,
        isolation: 'isolate',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: tokens.background,
        contain: 'layout style paint',
      }}
    >
      <PhoneFrame model={model} built={frame.built} route={() => frame.route} />
    </div>
  )
}

export function PhoneView({ model }: { model: Model }) {
  const viewRef = useRef<HTMLDivElement | null>(null)
  const framesRef = useRef<HTMLDivElement | null>(null)
  const [frames, setFrames] = useState<Frame[]>(() => untrack(() => model.frames.get()))

  useEffect(() => {
    let initial = true
    return effect(() => {
      const next = model.frames.get()
      if (initial) {
        initial = false
        setFrames(next)
        return
      }
      untrack(() => {
        collectScope(() => {
          try {
            flushSync(() => setFrames(next))
          } catch {
            setFrames(next)
          }
        })
      })
    })
  }, [model])

  useDismissDrawer(model, viewRef)

  useEffect(() => {
    const framesEl = framesRef.current
    if (!framesEl) return
    return effect(() => {
      if (model.covered.get() && !model.drawer.moving()) blurInside(framesEl)
    })
  }, [model])

  return (
    <div
      ref={viewRef}
      style={{ position: 'relative', display: 'flex', minHeight: 0, minWidth: 0, flex: 1, flexDirection: 'column', overflow: 'clip' }}
    >
      <div
        ref={framesRef}
        style={{ position: 'relative', isolation: 'isolate', display: 'flex', minHeight: 0, minWidth: 0, flex: 1, flexDirection: 'column', contain: 'layout style paint' }}
      >
        {frames.map(frame => (
          <PhoneFrameItem key={screenKey(frame.route)} model={model} frame={frame} />
        ))}
      </div>
      <AsideCovers model={model} />
      <PhoneCard model={model} />
      <Scrim model={model} />
      <PhoneSidebar model={model} />
    </div>
  )
}
