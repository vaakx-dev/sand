import type { SheetSize } from '@sand/ui-shell/contract'
import { div, event, sig, type Child, type Props } from '@vaakx-dev/vrui'
import { stableGutter } from '../scroll/gutter'
import { floatingEdge } from '../surface'
import { scrim } from './scrim'

export type { SheetSize }

export type SheetProps = Props<HTMLDivElement> & {
  size?: SheetSize
  phone?: 'sheet' | 'screen'
  grab?: () => void
}

const sheetWidths: Record<SheetSize, string> = { sm: 'sm:max-w-md', md: 'sm:max-w-lg', lg: 'sm:max-w-xl' }

const backdrop =
  (placement: string) =>
  (close: () => void, ...children: Child[]) =>
    scrim({ close, from: document.activeElement, class: placement, onMouseDown: event(close, { self: true }) }, ...children)

export const overlay = backdrop('absolute inset-0 items-end pt-12 sm:items-start sm:justify-center sm:px-3 sm:pt-20 sm:pb-3')

export const screenOverlay = backdrop('absolute inset-0 sm:items-start sm:justify-center sm:px-3 sm:pt-20 sm:pb-3')

const phoneFrames = {
  sheet: 'max-h-full bg-neutral-950 animate-rise',
  screen: 'h-full bg-neutral-900 pt-safe animate-fade sm:h-auto sm:max-h-full sm:bg-neutral-950 sm:pt-0',
}

const DISMISS_DISTANCE_PX = 80

export const dragDismiss = (close: () => void) => {
  const offset = sig(0)
  let start: number | undefined
  const release = () => {
    if (start === undefined) return
    start = undefined
    if (offset.get() > DISMISS_DISTANCE_PX) close()
    else offset.set(0)
  }
  const handle = div(
    {
      'data-part': 'sheet-grab',
      class: 'flex h-5 shrink-0 cursor-grab touch-none items-center justify-center sm:hidden',
      onPointerDown: (pressed: PointerEvent) => {
        start = pressed.clientY
        if (pressed.target instanceof Element) pressed.target.setPointerCapture(pressed.pointerId)
      },
      onPointerMove: (moved: PointerEvent) => {
        if (start !== undefined) offset.set(Math.max(0, moved.clientY - start))
      },
      onPointerUp: release,
      onPointerCancel: release,
    },
    div({ 'aria-hidden': 'true', class: 'rounded-full bg-neutral-600', style: { width: '36px', height: '4px' } }),
  )
  return { handle, style: () => (offset.get() ? { transform: `translateY(${offset.get()}px)` } : {}) }
}

export const sheet = ({ size = 'lg', phone = 'sheet', grab, class: extra, ...props }: SheetProps, ...children: Child[]) => {
  const drag = grab ? dragDismiss(grab) : undefined
  return div(
    {
      role: 'dialog',
      'data-part': 'sheet',
      ...(drag && { style: drag.style }),
      ...props,
      class: ['ui-panel flex w-full flex-col overflow-hidden pb-safe sm:pb-0 sm:animate-none', phoneFrames[phone], floatingEdge, sheetWidths[size], extra],
    },
    drag?.handle ?? null,
    ...children,
  )
}

export const sheetBody = ({ class: extra, ...props }: Props<HTMLDivElement>, ...children: Child[]) =>
  div({ style: stableGutter, ...props, class: ['flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-1 pb-4', extra] }, ...children)

export const sheetFoot = (...children: Child[]) =>
  div(
    {
      'data-part': 'sheet-foot',
      class: 'flex shrink-0 items-center justify-end gap-2 overflow-hidden border-t border-neutral-800 px-4 pt-3',
      style: { ...stableGutter, paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' },
    },
    ...children,
  )

export const sheetStep = (body: Child, ...foot: Child[]) =>
  div({ class: 'flex min-h-0 flex-1 flex-col' }, sheetBody({}, body), foot.length ? sheetFoot(...foot) : null)
