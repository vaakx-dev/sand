import { followDrag, useSandTheme, type Drag } from '@sand/ui'
import { useEffect, useRef, type PointerEvent } from 'react'
import { projected } from './swipes'

const DISMISS_PX = 80
const FLICK_MIN_PX = 24

function pull(panel: HTMLElement, event: PointerEvent, dismiss: () => void): Drag {
  let distance = 0
  return followDrag({
    move(delta) {
      distance = Math.max(0, delta)
      panel.style.transform = distance ? `translate3d(0, ${distance}px, 0)` : ''
    },
    end(velocity) {
      panel.style.transform = ''
      const flick = distance >= FLICK_MIN_PX && projected(distance, velocity) > DISMISS_PX
      if (distance > DISMISS_PX || flick) dismiss()
    },
  }, event.clientY, event.timeStamp)
}

function PullHandle({ height, dismiss }: { height: number; dismiss: () => void }) {
  const { tokens } = useSandTheme()
  const active = useRef<{ id: number; drag: Drag } | null>(null)
  useEffect(() => () => active.current?.drag.cancel(), [])

  function start(event: PointerEvent<HTMLDivElement>) {
    const panel = event.currentTarget.parentElement
    if (!panel || active.current || !event.isPrimary || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    active.current = { id: event.pointerId, drag: pull(panel, event, dismiss) }
  }

  function move(event: PointerEvent) {
    if (active.current?.id === event.pointerId) active.current.drag.move(event.clientY, event.timeStamp)
  }

  function release(event: PointerEvent) {
    if (active.current?.id !== event.pointerId) return
    active.current.drag.end(event.timeStamp, event.clientY)
    active.current = null
  }

  function cancel(event: PointerEvent) {
    if (active.current?.id !== event.pointerId) return
    active.current.drag.cancel()
    active.current = null
  }

  return (
    <div
      style={{ display: 'flex', height, flexShrink: 0, cursor: 'grab', alignItems: 'center', justifyContent: 'center', touchAction: 'none' }}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
    >
      <div style={{ height: 4, width: 36, borderRadius: 9999, backgroundColor: tokens.borderColor }} />
    </div>
  )
}

export { PullHandle }
