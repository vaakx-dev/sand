import { listen } from '@vaakx-dev/vrui'

type Way = 'up' | 'down'

const INTENT_MS = 500
const UP_KEYS = new Set(['ArrowUp', 'PageUp', 'Home'])
const SCROLL_KEYS = new Set([...UP_KEYS, 'ArrowDown', 'PageDown', 'End', ' '])

const keyWay = ({ key, shiftKey }: KeyboardEvent): Way => (UP_KEYS.has(key) || (key === ' ' && shiftKey) ? 'up' : 'down')

export const scrollIntent = (scroller: HTMLElement) => {
  let inputAt = -Infinity
  let way: Way = 'down'
  let holding = false
  let touchY = 0

  const toward = (next: Way) => {
    inputAt = performance.now()
    way = next
  }

  const press = () => {
    holding = true
    toward('up')
  }

  const release = () => {
    if (!holding) return
    holding = false
    toward('up')
  }

  const touched = ({ touches }: TouchEvent) => {
    touchY = touches[0]?.clientY ?? touchY
  }

  const dragged = (event: TouchEvent) => {
    const before = touchY
    touched(event)
    toward(touchY > before ? 'up' : 'down')
  }

  const scrollsHere = ({ key, target }: KeyboardEvent) =>
    SCROLL_KEYS.has(key) && (target === document.body || (target instanceof Node && scroller.contains(target)))

  listen(scroller, 'wheel', (event: WheelEvent) => toward(event.deltaY < 0 ? 'up' : 'down'), { passive: true })
  listen(scroller, 'touchstart', touched, { passive: true })
  listen(scroller, 'touchmove', dragged, { passive: true })
  listen(scroller, 'pointerdown', press)
  listen(document, 'pointerup', release)
  listen(document, 'pointercancel', release)
  listen(document, 'keydown', (event: KeyboardEvent) => {
    if (scrollsHere(event)) toward(keyWay(event))
  })

  return {
    raising: () => holding || (way === 'up' && performance.now() - inputAt < INTENT_MS),
    intend: () => toward('up'),
  }
}
