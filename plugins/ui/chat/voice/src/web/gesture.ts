import { listen } from '@sand/reactive'
import { joinDisposers } from '@sand/util'

const HOLD_MS = 300

interface Controls {
  ready(): boolean
  recordingSince(): number | undefined
  press(): void
  finish(): void
}

interface Button extends EventTarget {
  setPointerCapture(pointerId: number): void
}

function gesture({ ready, recordingSince, press, finish }: Controls) {
  return (button: Button) => {
    let held: number | undefined
    let consumed = false

    function release(event: PointerEvent) {
      if (held === event.pointerId) held = undefined
    }

    return joinDisposers(
      listen<PointerEvent>(button, 'pointerdown', event => {
        if (!event.isPrimary || event.button !== 0) return
        consumed = ready()
        if (!consumed) return
        held = event.pointerId
        try {
          button.setPointerCapture(event.pointerId)
        } catch {}
        press()
      }),
      listen<PointerEvent>(button, 'pointerup', event => {
        if (held !== event.pointerId) return
        held = undefined
        const since = recordingSince()
        if (since !== undefined && Date.now() - since >= HOLD_MS) finish()
      }),
      listen(button, 'pointercancel', release),
      listen(button, 'lostpointercapture', release),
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
