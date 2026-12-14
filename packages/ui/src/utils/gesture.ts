export type Way = 'left' | 'right' | 'up' | 'down'

export type Direction = Way | 'undecided'

const LOCK_DISTANCE = 10
const SYSTEM_EDGE_PX = 24

const vertical = (dy: number): Way => (dy < 0 ? 'up' : 'down')
const sideways = (dx: number): Way => (dx < 0 ? 'left' : 'right')

export const direction = (dx: number, dy: number): Direction => {
  const across = Math.abs(dx)
  const down = Math.abs(dy)
  if (down > LOCK_DISTANCE && down > across) return vertical(dy)
  if (across < LOCK_DISTANCE) return 'undecided'
  return sideways(dx)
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

const SCROLLABLE = /(auto|scroll|overlay)/

export const canScrollToward = (target: EventTarget | null, way: Way, stopAt?: Element | null): boolean => {
  let current = elementOf(target)
  while (current && current !== stopAt) {
    const style = getComputedStyle(current)
    if (way === 'left' || way === 'right') {
      if (SCROLLABLE.test(style.overflowX) && current.scrollWidth > current.clientWidth + 1) {
        if (way === 'left' && current.scrollLeft > 0) return true
        if (way === 'right' && current.scrollLeft + current.clientWidth < current.scrollWidth - 1) return true
      }
    } else {
      if (SCROLLABLE.test(style.overflowY) && current.scrollHeight > current.clientHeight + 1) {
        if (way === 'up' && current.scrollTop > 0) return true
        if (way === 'down' && current.scrollTop + current.clientHeight < current.scrollHeight - 1) return true
      }
    }
    current = current.parentElement
  }
  return false
}
