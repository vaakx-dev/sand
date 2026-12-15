import { listen, onTimeout, scoped } from '@sand/reactive'

export interface PressAt {
  x: number
  y: number
  touch: boolean
  from: HTMLElement
}

const holdMs = 450
const slop = 10

interface TouchPress {
  down: PointerEvent
  ancestors: { node: Element; top: number }[]
  blocked: boolean
  stop?: () => void
  hold?: () => void
}

const presses = new WeakMap<PointerEvent, TouchPress>()

const moved = (press: TouchPress) => press.ancestors.some(({ node, top }) => node.scrollTop !== top)

const finish = (press: TouchPress) => {
  press.stop?.()
  press.stop = undefined
  press.hold = undefined
}

const cancel = (press: TouchPress) => {
  finish(press)
  press.blocked = true
}

export const guardTouches = () => {
  const scrolling = new WeakSet<EventTarget>()
  let press: TouchPress | undefined
  let blockedClick: number | undefined

  const scroll = ({ target }: Event) => {
    if (!target) return
    if (press && (target === document || press.ancestors.some(({ node }) => node === target))) return cancel(press)
    if ('onscrollend' in document) scrolling.add(target)
  }

  const stopped = ({ target }: Event) => {
    if (target) scrolling.delete(target)
  }

  const reset = () => {
    if (press) cancel(press)
    press = undefined
    blockedClick = undefined
  }

  const down = (event: PointerEvent) => {
    reset()
    if (event.pointerType !== 'touch') return
    const path = event.composedPath()
    let blocked = !event.isPrimary
    for (const node of path) {
      if (scrolling.delete(node)) blocked = true
    }
    const ancestors = path.filter(node => node instanceof Element).map(node => ({ node, top: node.scrollTop }))
    press = { down: event, ancestors, blocked }
    presses.set(event, press)
  }

  const update = (event: PointerEvent) => {
    if (!press || event.pointerId !== press.down.pointerId) return
    const { clientX, clientY } = press.down
    if (event.type === 'pointercancel') return reset()
    if (Math.hypot(event.clientX - clientX, event.clientY - clientY) > slop) cancel(press)
    if (event.type !== 'pointerup') return
    if (press.blocked || moved(press)) blockedClick = event.pointerId
    finish(press)
    press = undefined
  }

  const activate = (event: MouseEvent) => {
    if (event.type === 'contextmenu') {
      if (!press) return
      press.hold?.()
      if (!press.blocked && !moved(press)) return
    } else {
      if (blockedClick === undefined) return
      if (event instanceof PointerEvent ? event.pointerId !== blockedClick : !event.detail) return
      blockedClick = undefined
    }
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  listen(document, 'scroll', scroll, true)
  listen(document, 'scrollend', stopped, true)
  listen(document, 'pointerdown', down, true)
  listen(document, 'pointermove', update, true)
  listen(document, 'pointerup', update, true)
  listen(document, 'pointercancel', update, true)
  listen(document, 'click', activate, true)
  listen(document, 'contextmenu', activate, true)
  listen(document, 'keydown', reset, true)
  scoped(reset)
}

const keyboardPoint = (node: HTMLElement) => {
  const box = node.getBoundingClientRect()
  return { x: box.left + 16, y: box.bottom - 4 }
}

const pointOf = (event: MouseEvent, node: HTMLElement) => (event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : keyboardPoint(node))

export const pressMenu = (open: (at: PressAt) => void) => ({
  onPointerDown(event: PointerEvent) {
    const press = presses.get(event)
    const node = event.currentTarget
    if (!press || press.blocked || press.hold || !(node instanceof HTMLElement)) return
    press.hold = () => {
      cancel(press)
      if (!node.isConnected || moved(press)) return
      navigator.vibrate?.(10)
      open({ x: event.clientX, y: event.clientY, touch: true, from: node })
    }
    press.stop = onTimeout(press.hold, holdMs)
  },
  onContextMenu(event: MouseEvent) {
    event.preventDefault()
    const node = event.currentTarget
    if (node instanceof HTMLElement) open({ ...pointOf(event, node), touch: false, from: node })
  },
})
