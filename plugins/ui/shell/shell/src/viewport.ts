import { effect, listen, sig, whenSettled } from '@sand/reactive'
import type { SystemBars } from '@sand/web/contract'
import type { CSSProperties } from 'react'

export interface VisibleArea {
  top: number
  height: number
}

const besideKeyboard = (): VisibleArea | undefined => {
  const visible = window.visualViewport
  if (!visible || visible.scale !== 1 || visible.height >= window.innerHeight) return undefined
  return { top: visible.offsetTop, height: visible.height }
}

const keyboardArea = () => {
  const area = sig<VisibleArea | undefined>(undefined)
  const update = () => area.set(besideKeyboard())
  whenSettled(update)
  if (window.visualViewport) {
    listen(window.visualViewport, 'resize', update)
    listen(window.visualViewport, 'scroll', update)
  }
  return area
}

const fitArea = (area: VisibleArea | undefined): CSSProperties =>
  area ? { top: `${area.top}px`, bottom: 'auto', height: `${area.height}px`, paddingBottom: '0px' } : {}

const syncBarSurface = (bars: SystemBars | undefined, active: () => boolean, node: HTMLElement) => {
  if (!bars) return
  return effect(() => {
    if (!active()) return
    return bars.surface(() => getComputedStyle(node).backgroundColor)
  })
}

export { fitArea, keyboardArea, syncBarSurface }
