import { disposeAll, sig, useSignal, type Sig } from '@sand/reactive'
import { dismissible } from '@sand/ui'
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { onPressOutside, popupTrigger } from '../layers/outside'
import { withProps, classes, content, type Child, type ClassValue, type Props } from '../live'

interface Popover extends Props<HTMLDivElement> {
  flat?: boolean
  placed?: 'fixed' | 'absolute'
}
export const popover = (close: () => void, { flat, placed, onMount, ...props }: Popover, ...children: Child[]) => {
  const mount = (node: HTMLDivElement) => {
    const stops = [dismissible(close), onPressOutside(node, close)]
    const stop = onMount?.(node)
    if (stop) stops.push(stop)
    return () => disposeAll(stops)
  }
  return withProps(
    { ...props, onMount: mount },
    [placed === 'fixed' ? 'fixed z-40' : 'absolute z-20', 'ui-panel flex min-w-48 flex-col bg-neutral-950 p-1.5 animate-fade', !flat && 'ui-floating'],
    attrs => (
      <div role="menu" {...attrs}>
        {content(children)}
      </div>
    ),
  )
}

export const chipPopover = (close: () => void, { class: place, width }: { class: ClassValue; width?: string }, ...children: Child[]) =>
  popover(
    close,
    {
      class: ['bottom-full mb-2 overflow-auto', !width && 'w-80', place],
      style: { width, maxWidth: 'calc(100vw - 2rem)', maxHeight: 'calc(100vh - 8rem)' },
    },
    ...children,
  )

type Placement = 'below-left' | 'below-right' | 'above-left' | 'above-right' | 'auto-left' | 'auto-right'

type Side = 'below' | 'above'
type Edge = 'left' | 'right'

const triggerProps = (open: Sig<boolean>) => ({ ...popupTrigger(open), onClick: open.toggle() })

interface DropdownProps {
  trigger(press: ReturnType<typeof triggerProps>, open: Sig<boolean>): Child
  items(close: () => void): Child[]
  placement?: Placement
  keepFocus?: boolean
  class?: ClassValue
  menuClass?: ClassValue
  flat?: boolean
  width?: string
  open?: Sig<boolean>
}

interface Placed {
  left: number
  top: string
  bottom: string
  maxHeight: number | undefined
  width: string | undefined
}

const MARGIN = 8
const MAX_WIDTH = `calc(100vw - ${MARGIN * 2}px)`
const GAPS: Record<Side, number> = { below: 4, above: 8 }

const roomOf = (anchor: HTMLElement) => {
  const { top, bottom } = anchor.getBoundingClientRect()
  return {
    above: Math.max(0, top - GAPS.above - MARGIN),
    below: Math.max(0, innerHeight - bottom - GAPS.below - MARGIN),
  }
}

const sideFor = (placement: Placement, anchor: HTMLElement, height: number): Side => {
  const [wanted] = placement.split('-') as [Side | 'auto']
  const room = roomOf(anchor)
  const other: Side = wanted === 'above' ? 'below' : 'above'
  if (wanted === 'auto') return room.above > room.below ? 'above' : 'below'
  return room[wanted] < height && room[other] > room[wanted] ? other : wanted
}

const widthOf = (anchor: HTMLElement, width?: string) => (width === '100%' ? `${anchor.getBoundingClientRect().width}px` : width)

const clampedLeft = (anchorRect: DOMRect, menuWidth: number, edge: Edge) => {
  const desired = edge === 'right' ? anchorRect.right - menuWidth : anchorRect.left
  return Math.max(MARGIN, Math.min(desired, innerWidth - menuWidth - MARGIN))
}

const positionOf = (anchor: HTMLElement, node: HTMLElement, placement: Placement, width?: string): Placed => {
  const edge = placement.split('-')[1] as Edge
  const anchorRect = anchor.getBoundingClientRect()
  const side = sideFor(placement, anchor, node.scrollHeight)
  const room = roomOf(anchor)[side]
  const menuWidth = node.getBoundingClientRect().width
  return {
    left: clampedLeft(anchorRect, menuWidth, edge),
    top: side === 'below' ? `${anchorRect.bottom + GAPS.below}px` : 'auto',
    bottom: side === 'above' ? `${innerHeight - anchorRect.top + GAPS.above}px` : 'auto',
    maxHeight: room,
    width: widthOf(anchor, width),
  }
}

function Dropdown({ trigger, items, placement = 'below-left', keepFocus, class: extra, menuClass, flat, width, open: provided }: DropdownProps) {
  const [local] = useState(() => sig(false))
  const open = provided ?? local
  const visible = useSignal(open)
  const anchor = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const close = () => open.set(false)
  useLayoutEffect(() => {
    const node = panel.current
    const trigger = anchor.current
    if (!visible || !node || !trigger) return
    const update = () => {
      const place = positionOf(trigger, node, placement, width)
      Object.assign(node.style, {
        left: `${place.left}px`,
        top: place.top,
        bottom: place.bottom,
        width: place.width ?? '',
        maxHeight: `${place.maxHeight}px`,
      })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    observer.observe(trigger)
    window.addEventListener('resize', update)
    document.addEventListener('scroll', update, true)
    const stop = dismissible(close)
    const outside = onPressOutside(node, close, [trigger, node])
    return () => {
      stop()
      outside()
      observer.disconnect()
      window.removeEventListener('resize', update)
      document.removeEventListener('scroll', update, true)
    }
  }, [visible, placement, width, open])
  return (
    <div ref={anchor} className={classes('relative flex min-w-0', extra)} onMouseDown={keepFocus ? event => event.preventDefault() : undefined}>
      {content(trigger(triggerProps(open), open))}
      {visible &&
        createPortal(
          <div
            data-dropdown-layer=""
            ref={panel}
            role="menu"
            style={{ maxWidth: MAX_WIDTH }}
            className={classes(
              'ui-panel fixed z-40 flex min-w-48 flex-col overflow-y-auto bg-neutral-950 p-1.5 animate-fade',
              !flat && 'ui-floating',
              !width && 'w-max max-w-80',
              menuClass,
            )}
          >
            {content(items(close))}
          </div>,
          document.body,
        )}
    </div>
  )
}
export const dropdown = (props: DropdownProps) => <Dropdown {...props} />
