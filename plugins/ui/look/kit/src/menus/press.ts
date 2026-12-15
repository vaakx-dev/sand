import { listen, onTimeout, scoped } from '@sand/reactive'

export interface PressAt {
  x: number
  y: number
  touch: boolean
  from: HTMLElement
}

const holdMs = 450
const momentumMs = 200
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
  const recent = new WeakMap<EventTarget, number>()
  let press: TouchPress | undefined

  const scroll = ({ target, timeStamp }: Event) => {
    if (!press || !target) return
    if (target !== document && !press.ancestors.some(({ node }) => node === target)) return
    recent.set(target, timeStamp)
    cancel(press)
  }

  const reset = () => {
    if (press) cancel(press)
    press = undefined
  }

  const down = (event: PointerEvent) => {
    reset()
    if (event.pointerType !== 'touch') return
    const path = event.composedPath()
    const blocked = !event.isPrimary || path.some(node => event.timeStamp - (recent.get(node) ?? -Infinity) < momentumMs)
    const ancestors = path.filter(node => node instanceof Element).map(node => ({ node, top: node.scrollTop }))
    press = { down: event, ancestors, blocked }
    presses.set(event, press)
  }

  const update = (event: PointerEvent) => {
    if (!press || event.pointerId !== press.down.pointerId) return
    const { clientX, clientY } = press.down
    if (event.type === 'pointercancel' || Math.hypot(event.clientX - clientX, event.clientY - clientY) > slop) cancel(press)
    if (event.type === 'pointerup') finish(press)
  }

  const activate = (event: MouseEvent) => {
    if (!press || (event.type === 'click' && !event.detail && !(event instanceof PointerEvent && event.pointerType === 'touch'))) return
    if (event.type === 'contextmenu') press.hold?.()
    const blocked = press.blocked || moved(press)
    if (!blocked) {
      if (event.type === 'click') reset()
      return
    }
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  listen(document, 'scroll', scroll, true)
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
