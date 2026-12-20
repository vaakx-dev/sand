import { listen } from '@sand/reactive'
import { joinDisposers } from '@sand/util'

interface Controls {
  ready(): boolean
  press(): void
  finish(): void
}

interface Button extends EventTarget {
  setPointerCapture(pointerId: number): void
}

function gesture({ ready, press, finish }: Controls) {
  return (button: Button) => {
    let held: { id: number; since: number } | undefined
    let consumed = false

    function release(event: PointerEvent) {
      if (held?.id === event.pointerId) held = undefined
    }

    return joinDisposers(
      listen<PointerEvent>(button, 'pointerdown', event => {
        if (!event.isPrimary || event.button !== 0) return
        consumed = ready()
        if (!consumed) return
        held = { id: event.pointerId, since: event.timeStamp }
        button.setPointerCapture(event.pointerId)
        press()
      }),
      listen<PointerEvent>(button, 'pointerup', event => {
        if (held?.id !== event.pointerId) return
        const elapsed = event.timeStamp - held.since
        held = undefined
        if (elapsed >= 300) finish()
      }),
      listen(button, 'pointercancel', release),
      listen(button, 'lostpointercapture', release),
      listen(button, 'contextmenu', event => {
        if (held) event.preventDefault()
      }),
      listen<MouseEvent>(button, 'click', event => {
        if (!consumed || !event.detail) press()
        consumed = false
      }),
    )
  }
}

export { gesture }
