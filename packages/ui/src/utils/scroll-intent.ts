import { listen } from '@sand/reactive'

export type ScrollWay = 'up' | 'down'

export interface ScrollInputOptions {
  keyTarget?: EventTarget
  allowKey?: (event: KeyboardEvent) => boolean
}

const INTENT_MS = 500
const UP_KEYS = new Set(['ArrowUp', 'PageUp', 'Home'])
const SCROLL_KEYS = new Set([...UP_KEYS, 'ArrowDown', 'PageDown', 'End', ' '])
const SCROLL_INTENT_EVENT = 'sand:scroll-intent'

const keyWay = ({ key, shiftKey }: KeyboardEvent): ScrollWay => (UP_KEYS.has(key) || (key === ' ' && shiftKey) ? 'up' : 'down')

export function watchScrollWay(
  target: EventTarget,
  onWay: (way: ScrollWay) => void,
  { keyTarget = target, allowKey = () => true }: ScrollInputOptions = {},
): () => void {
  let touchY = 0

  const touched = ({ touches }: TouchEvent) => {
    touchY = touches[0]?.clientY ?? touchY
  }

  const dragged = (event: TouchEvent) => {
    const before = touchY
    touched(event)
    if (touchY !== before) onWay(touchY > before ? 'up' : 'down')
  }

  const stops = [
    listen(
      target,
      'wheel',
      (event: WheelEvent) => {
        if (!event.ctrlKey && event.deltaY !== 0) onWay(event.deltaY < 0 ? 'up' : 'down')
      },
      { passive: true },
    ),
    listen(target, 'touchstart', touched, { passive: true }),
    listen(target, 'touchmove', dragged, { passive: true }),
    listen(keyTarget, 'keydown', (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key) && allowKey(event)) onWay(keyWay(event))
    }),
  ]
  return () => {
    for (const stop of stops) stop()
  }
}

export function reportScrollIntent(target: EventTarget, way: ScrollWay): void {
  target.dispatchEvent(new CustomEvent<ScrollWay>(SCROLL_INTENT_EVENT, { bubbles: true, detail: way }))
}

export function scrollIntent(scroller: HTMLElement) {
  let inputAt = -Infinity
  let way: ScrollWay = 'down'
  let holding = false
  let pending: { at: number; accept(): void } | undefined

  const toward = (next: ScrollWay) => {
    inputAt = performance.now()
    way = next
    pending = undefined
  }

  const press = (event: PointerEvent) => {
    if (event.target !== scroller || event.offsetX < scroller.clientWidth) return
    holding = true
    toward('up')
  }

  const release = () => {
    if (!holding) return
    holding = false
    toward('up')
  }

  const scrollsHere = ({ target }: KeyboardEvent) =>
    target === document.body || (target instanceof Node && scroller.contains(target))

  const stops = [
    watchScrollWay(scroller, toward, { keyTarget: document, allowKey: scrollsHere }),
    listen(scroller, SCROLL_INTENT_EVENT, (event: CustomEvent<ScrollWay>) => {
      const candidate = pending
      toward(event.detail)
      if (candidate && event.detail === 'up' && inputAt - candidate.at < INTENT_MS) candidate.accept()
    }),
    listen(scroller, 'pointerdown', press),
    listen(scroller, 'pointermove', (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || !event.buttons || !event.movementY) return
      toward(event.movementY < 0 ? 'up' : 'down')
    }),
    listen(document, 'pointerup', release),
    listen(document, 'pointercancel', release),
  ]

  return {
    reset() {
      holding = false
      pending = undefined
      inputAt = -Infinity
    },
    raising: () => holding || (way === 'up' && performance.now() - inputAt < INTENT_MS),
    onLateRelay(accept: () => void) {
      pending = { at: performance.now(), accept }
    },
    intend: () => toward('up'),
    dispose: () => {
      for (const stop of stops) stop()
    },
  }
}
