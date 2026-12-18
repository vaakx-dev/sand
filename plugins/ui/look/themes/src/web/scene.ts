import { listen, onMedia, onRaf } from '@sand/reactive'
import type { SceneId } from '../contract'
import type { Mode } from '../palette'
import { sceneCanvasStyle } from './look'
import { scenes, type Colors } from './scenes'

const reducedMotion = '(prefers-reduced-motion: reduce)'
const coarsePointer = '(pointer: coarse)'
const restingTime = 12

export interface SceneRun {
  id: SceneId
  colors: Colors
  mode: Mode
  moving: boolean
}

export const runScene = ({ id, colors, mode, moving }: SceneRun) => {
  const { draw } = scenes[id]
  const node = document.createElement('canvas')
  node.setAttribute('aria-hidden', 'true')
  node.dataset.part = 'background'
  node.setAttribute('style', sceneCanvasStyle)
  const pen = node.getContext('2d')
  const coarse = window.matchMedia(coarsePointer)
  let reduced = false
  let frame: (() => void) | undefined
  let last = 0
  const started = performance.now()

  const still = () => reduced || !moving || document.hidden

  const paint = (now: number) => {
    if (!pen) return
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    const w = window.innerWidth
    const h = window.innerHeight
    if (node.width !== Math.round(w * ratio) || node.height !== Math.round(h * ratio)) {
      node.width = Math.round(w * ratio)
      node.height = Math.round(h * ratio)
    }
    pen.setTransform(ratio, 0, 0, ratio, 0, 0)
    draw(pen, w, h, still() ? restingTime : restingTime + (now - started) / 1000, colors, mode)
  }

  const tick = (now: number) => {
    frame = undefined
    if (still()) return
    const frameMs = 1000 / (coarse.matches ? 12 : 30)
    if (now - last >= frameMs) {
      last = now
      paint(now)
    }
    frame = onRaf(tick)
  }

  const restart = () => {
    frame?.()
    frame = undefined
    if (document.hidden) return
    last = performance.now()
    paint(last)
    if (!still()) frame = onRaf(tick)
  }

  document.body.appendChild(node)
  const stops = [
    onMedia(reducedMotion, matches => {
      reduced = matches
      restart()
    }),
    listen(window, 'resize', restart),
    listen(document, 'visibilitychange', restart),
  ]
  return () => {
    frame?.()
    for (const stop of stops) stop()
    node.remove()
  }
}
