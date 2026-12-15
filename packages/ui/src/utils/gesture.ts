import { listen } from '@sand/reactive'
import { followDrag, type Drag, type SwipeTrack } from './slide'

export type Way = 'left' | 'right' | 'up' | 'down'

export type Direction = Way | 'undecided'

const LOCK_DISTANCE = 10
const SYSTEM_EDGE_PX = 24

const vertical = (dy: number): Way => (dy < 0 ? 'up' : 'down')
const sideways = (dx: number): Way => (dx < 0 ? 'left' : 'right')

export const direction = (dx: number, dy: number): Direction => {
  const across = Math.abs(dx)
  const down = Math.abs(dy)
  if (across >= LOCK_DISTANCE && across >= down * 1.5) return sideways(dx)
  return down >= LOCK_DISTANCE && down > across ? vertical(dy) : 'undecided'
}

export const alongWay = (way: Way, dx: number, dy: number) => (way === 'left' || way === 'right' ? dx : dy)

export const elementOf = (target: EventTarget | null) =>
  target instanceof Element ? target : target instanceof Node ? target.parentElement : null

export const editing = (target: EventTarget | null) =>
  Boolean(elementOf(target)?.closest('input, textarea, select, [contenteditable]'))

const covers = ({ left, right, top, bottom }: DOMRect, x: number, y: number) =>
  x >= left && x <= right && y >= top && y <= bottom

export const onSelection = (x: number, y: number) => {
  const selection = typeof getSelection === 'function' ? getSelection() : null
  if (!selection?.rangeCount || selection.isCollapsed) return false
  return [...selection.getRangeAt(0).getClientRects()].some(rect => covers(rect, x, y))
}

export const selectingIn = (node: EventTarget | null) => {
  const selection = typeof getSelection === 'function' ? getSelection() : null
  return Boolean(selection && !selection.isCollapsed && node instanceof Node && node.contains(selection.anchorNode))
}

export const fromSystemEdge = (x: number, width = typeof window !== 'undefined' ? window.innerWidth : 0) =>
  x <= SYSTEM_EDGE_PX || x >= width - SYSTEM_EDGE_PX

type BeginSwipe = (way: Way, event: TouchEvent, start: Touch) => SwipeTrack | undefined

export const watchSwipes = (root: Document | Window, begin: BeginSwipe, accepts?: (start: Touch) => boolean) => {
  let start: { touch: Touch; time: number } | undefined
  let active: { way: Way; drag: Drag } | undefined
  const passive = { passive: true }

  const cancel = () => {
    active?.drag.cancel()
    active = undefined
    start = undefined
  }

  const down = ({ touches, timeStamp }: TouchEvent) => {
    cancel()
    const [touch] = touches
    if (touches.length !== 1 || !touch || fromSystemEdge(touch.clientX) || accepts?.(touch) === false) return
    start = { touch, time: timeStamp }
  }

  const lock = (event: TouchEvent, touch: Touch) => {
    if (!start || active) return
    const { touch: origin, time } = start
    const way = direction(touch.clientX - origin.clientX, touch.clientY - origin.clientY)
    if (way === 'undecided') return
    if (canScrollToward(origin.target, way)) return cancel()
    const swipe = begin(way, event, origin)
    if (!swipe) return cancel()
    active = { way, drag: followDrag(swipe, alongWay(way, origin.clientX, origin.clientY), time) }
  }

  const move = (event: TouchEvent) => {
    const [touch] = event.touches
    if (!touch) return
    lock(event, touch)
    if (active) active.drag.move(alongWay(active.way, touch.clientX, touch.clientY), event.timeStamp)
  }

  const release = (event: TouchEvent) => {
    const [touch] = event.changedTouches
    if (!touch) return cancel()
    lock(event, touch)
    if (active) active.drag.end(event.timeStamp, alongWay(active.way, touch.clientX, touch.clientY))
    active = undefined
    start = undefined
  }

  const scroll = ({ target }: Event) => {
    if (active?.way === 'left' || active?.way === 'right') return
    if (start?.touch.target instanceof Node && target instanceof Node && target.contains(start.touch.target)) cancel()
  }

  listen(root, 'touchstart', down, passive)
  listen(root, 'touchmove', move, passive)
  listen(root, 'touchend', release, passive)
  listen(root, 'touchcancel', cancel, passive)
  listen(root, 'scroll', scroll, true)
}

const SCROLLABLE = /(auto|scroll|overlay)/

export const canScrollToward = (target: EventTarget | null, way: Way, stopAt?: Element | null): boolean => {
  let current = elementOf(target)
  while (current && current !== stopAt) {
    const style = getComputedStyle(current)
    if (way === 'left' || way === 'right') {
      if (SCROLLABLE.test(style.overflowX) && current.scrollWidth > current.clientWidth + 1) {
        if (way === 'right' && current.scrollLeft > 0) return true
        if (way === 'left' && current.scrollLeft + current.clientWidth < current.scrollWidth - 1) return true
      }
    } else {
      if (SCROLLABLE.test(style.overflowY) && current.scrollHeight > current.clientHeight + 1) {
        if (way === 'down' && current.scrollTop > 0) return true
        if (way === 'up' && current.scrollTop + current.clientHeight < current.scrollHeight - 1) return true
      }
    }
    current = current.parentElement
  }
  return false
}
