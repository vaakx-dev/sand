import { listen } from '@sand/reactive'
import {
  alongWay,
  canScrollToward,
  direction,
  editing,
  followDrag,
  fromSystemEdge,
  hasOpenLayer,
  onSelection,
  type Drag,
} from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import type { Swipe, Way } from '../contract'

const edge = 24
const passive = { passive: true }

interface Press {
  x: number
  y: number
  target: EventTarget | null
  way?: Way
  drag?: Drag
}

const installed = () => matchMedia('(display-mode: standalone)').matches

const browserEdge = (x: number) => !installed() && (x < edge || x > document.documentElement.clientWidth - edge)

const blocked = (kit: Kit, target: EventTarget | null, { clientX, clientY }: Touch) =>
  kit.hasOpenLayer(true) || hasOpenLayer(true) || editing(target) || onSelection(clientX, clientY)

const startDrag = (press: Press, way: Way, { clientX, clientY }: Touch, time: number, begin: (way: Way) => Swipe | undefined) => {
  if (fromSystemEdge(press.x) || canScrollToward(press.target, way)) return
  const swipe = begin(way)
  return swipe && followDrag(swipe, alongWay(way, clientX, clientY), time)
}

export const swipeGesture = (kit: Kit, begin: (way: Way) => Swipe | undefined) => {
  let press: Press | undefined

  const release = ({ timeStamp }: TouchEvent) => {
    press?.drag?.end(timeStamp)
    press = undefined
  }

  listen(
    document,
    'touchstart',
    (event: TouchEvent) => {
      release(event)
      const [touch] = event.touches
      if (event.touches.length !== 1 || !touch || blocked(kit, event.target, touch) || browserEdge(touch.clientX)) return
      press = { x: touch.clientX, y: touch.clientY, target: event.target }
    },
    passive,
  )

  listen(
    document,
    'touchmove',
    (event: TouchEvent) => {
      const [touch] = event.touches
      if (!press || !touch) return
      if (press.drag && press.way) {
        press.drag.move(alongWay(press.way, touch.clientX, touch.clientY), event.timeStamp)
        return
      }
      const way = direction(touch.clientX - press.x, touch.clientY - press.y)
      if (way === 'undecided') return
      press.way = way
      press.drag = startDrag(press, way, touch, event.timeStamp, begin)
      if (!press.drag) press = undefined
    },
    passive,
  )

  listen(document, 'touchend', release, passive)
  listen(document, 'touchcancel', release, passive)
}
