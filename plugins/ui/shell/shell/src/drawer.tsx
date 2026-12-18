import { dismissible } from '@sand/ui'
import { effect, untrack, useComputed } from '@sand/reactive'
import { useEffect, useRef, type CSSProperties, type RefObject } from 'react'
import type { Model } from './model'

export const Z_STICKY = 20
export const Z_DRAWER = 30
export const Z_DIALOG = 40
export const Z_TOOLTIP = 50

type DrawerModel = Pick<Model, 'state' | 'drawer' | 'drawerShown' | 'drawerOpen' | 'setDrawer'>

export const slidesDrawer = (model: DrawerModel) => model.state.get() !== 'wide'

export const drawerPositionStyle = (model: Model): CSSProperties => {
  if (!slidesDrawer(model)) return { position: 'relative' }
  return {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    zIndex: Z_DRAWER,
    boxShadow: model.phone.get() ? undefined : '0 20px 25px -5px rgba(0,0,0,0.35), 0 8px 10px -6px rgba(0,0,0,0.3)',
  }
}

export function useDrawerSlideRef(model: DrawerModel, ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const node = ref.current
    if (!node) return
    return effect(() => {
      const sliding = slidesDrawer(model)
      if (sliding) {
        node.style.transform = `translateX(${(model.drawer.visual() - 1) * 100}%)`
        node.style.transition = model.drawer.transition('transform')
        const moving = model.drawer.moving()
        const hidden = !moving && !model.drawerShown.get()
        node.style.willChange = moving ? 'transform' : ''
        node.style.visibility = hidden ? 'hidden' : ''
        node.style.contentVisibility = hidden ? 'hidden' : ''
        node.style.contain = 'layout style paint'
      } else {
        node.style.transform = ''
        node.style.transition = ''
        node.style.willChange = ''
        node.style.visibility = ''
        node.style.contentVisibility = ''
        node.style.contain = ''
      }
    })
  }, [model, ref])
}

export function Scrim({ model }: { model: DrawerModel }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const sliding = useComputed(() => slidesDrawer(model))
  const open = useComputed(() => model.drawerOpen.get())

  useEffect(() => {
    const node = ref.current
    if (!node) return
    return effect(() => {
      const isSliding = slidesDrawer(model)
      if (isSliding) {
        node.style.opacity = String(model.drawer.visual())
        node.style.transition = model.drawer.transition('opacity')
        node.style.visibility = model.drawerShown.get() ? '' : 'hidden'
        node.style.willChange = model.drawer.moving() ? 'opacity' : ''
      } else {
        node.style.opacity = ''
        node.style.transition = ''
        node.style.visibility = ''
        node.style.willChange = ''
      }
    })
  }, [model])

  return (
    <div
      ref={ref}
      style={
        sliding
          ? {
              position: 'absolute',
              inset: 0,
              zIndex: Z_DRAWER,
              backgroundColor: 'rgba(20, 20, 20, 0.75)',
              pointerEvents: open ? 'auto' : 'none',
              contain: 'strict',
            }
          : { display: 'none' }
      }
      onClick={() => model.setDrawer(false)}
    />
  )
}

export function useDismissDrawer(model: Model) {
  useEffect(() => effect(() => {
    if (!model.drawerOpen.get()) return
    return untrack(() => dismissible(() => model.setDrawer(false), { overlay: false }))
  }), [model])
}
