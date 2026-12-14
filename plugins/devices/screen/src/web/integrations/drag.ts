import { useRef, type PointerEvent } from 'react'

export function useFrameDrag() {
  const frame = useRef<HTMLDivElement>(null)
  const offset = useRef({ x: 0, y: 0 })
  const drag = useRef<{ x: number; y: number } | null>(null)
  const transform = () => `translate3d(${offset.current.x}px, ${offset.current.y}px, 0)`
  const end = () => {
    drag.current = null
  }
  const handle = {
    onPointerDown(event: PointerEvent) {
      if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return
      event.currentTarget.setPointerCapture(event.pointerId)
      drag.current = { x: event.clientX - offset.current.x, y: event.clientY - offset.current.y }
    },
    onPointerMove(event: PointerEvent) {
      if (!drag.current || !frame.current) return
      offset.current = { x: event.clientX - drag.current.x, y: event.clientY - drag.current.y }
      frame.current.style.transform = transform()
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
  }
  return { frame, handle, transform: transform() }
}
