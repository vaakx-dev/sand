import { listen } from '@sand/reactive'
import { joinDisposers } from '@sand/util'

const HOLD_MS = 300

interface Controls {
  ready(): boolean
  press(): void
  finish(): void
  release?(): void
}

interface Button extends EventTarget {
  setPointerCapture(pointerId: number): void
}

function gesture({ ready, press, finish, release: releaseHold }: Controls) {
  return (button: Button) => {
    let held: number | undefined
    let downAt: number | undefined
    let downStamp: number | undefined
    let consumed = false

    function clearHold(event: PointerEvent) {
      if (held !== event.pointerId) return
      held = undefined
      downAt = undefined
      downStamp = undefined
    }

    return joinDisposers(
      listen<PointerEvent>(button, 'pointerdown', event => {
        if (!event.isPrimary || event.button !== 0) return
        consumed = ready()
        if (!consumed) return
        held = event.pointerId
        downAt = Date.now()
        downStamp = event.timeStamp
        try {
          button.setPointerCapture(event.pointerId)
        } catch {}
        press()
      }),
      listen<PointerEvent>(button, 'pointerup', event => {
        if (held !== event.pointerId) return
        const wall = downAt === undefined ? 0 : Date.now() - downAt
        const stamp = downStamp === undefined ? 0 : event.timeStamp - downStamp
        held = undefined
        downAt = undefined
        downStamp = undefined
        if (Math.max(wall, stamp) >= HOLD_MS) (releaseHold ?? finish)()
      }),
      listen(button, 'pointercancel', clearHold),
      listen(button, 'lostpointercapture', clearHold),
      listen(button, 'contextmenu', event => {
        if (held !== undefined) event.preventDefault()
      }),
      listen<MouseEvent>(button, 'click', event => {
        if (!consumed || !event.detail) press()
        consumed = false
      }),
    )
  }
}

export { gesture }
