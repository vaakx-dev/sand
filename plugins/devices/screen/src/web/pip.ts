import type { Kit } from '@sand/ui-kit/contract'
import { div, show, sig, span, type Child } from '@vaakx-dev/vrui'

interface PipFrameProps {
  kit: Kit
  ariaLabel: string
  openLabel: string
  visible: () => boolean
  title: () => string
  onOpenTab: () => void
  onClose: () => void
  screen: Child
  actions: Child[]
}

interface DragState {
  startX: number
  startY: number
  originX: number
  originY: number
}

const pipFrame = ({ kit, ariaLabel, openLabel, visible, title, onOpenTab, onClose, screen, actions }: PipFrameProps) => {
  const offset = sig({ x: 0, y: 0 })
  let drag: DragState | undefined

  const onHeaderPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return
    if ((event.target as HTMLElement).closest('button')) return
    const target = event.currentTarget as HTMLElement
    target.setPointerCapture?.(event.pointerId)
    const current = offset.get()
    drag = { startX: event.clientX, startY: event.clientY, originX: current.x, originY: current.y }
  }

  const onHeaderPointerMove = (event: PointerEvent) => {
    if (!drag) return
    offset.set({
      x: drag.originX + (event.clientX - drag.startX),
      y: drag.originY + (event.clientY - drag.startY),
    })
  }

  const endDrag = () => {
    drag = undefined
  }

  return show(visible, () =>
    div(
      {
        'aria-label': ariaLabel,
        class: 'ui-panel pointer-events-auto fixed right-4 bottom-20 z-30 flex w-48 flex-col overflow-hidden rounded-lg border border-neutral-700 bg-neutral-900 shadow-lg',
        style: () => {
          const { x, y } = offset.get()
          return x === 0 && y === 0 ? {} : { transform: `translate3d(${x}px, ${y}px, 0)` }
        },
      },
      div(
        {
          class: 'flex h-8 shrink-0 cursor-move items-center justify-between gap-1 border-b border-neutral-800 px-2 select-none',
          onPointerDown: onHeaderPointerDown,
          onPointerMove: onHeaderPointerMove,
          onPointerUp: endDrag,
          onPointerCancel: endDrag,
        },
        span({ class: 'min-w-0 flex-1 truncate text-xs font-medium text-neutral-200' }, title),
        kit.iconButton({ title: openLabel, 'aria-label': openLabel, onClick: onOpenTab }, kit.icon('external', 'xs')),
        kit.closeButton({ size: 'sm', title: 'Close mini-player', onClick: onClose }),
      ),
      div({ class: 'flex h-64 flex-col p-1.5' }, screen),
      div({ class: 'flex shrink-0 items-center justify-center gap-1 border-t border-neutral-800 px-1.5 py-1' }, ...actions),
    ),
  )
}

export { pipFrame, type PipFrameProps }
