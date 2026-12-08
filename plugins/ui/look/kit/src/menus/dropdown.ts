import { popupTrigger } from '../layers/outside'
import { disposeAll, div, onDocument, onRaf, onWindow, portal, preventThen, resizeObserver, show, sig, type Child, type ClassValue, type Sig } from '@vaakx-dev/vrui'
import { popover } from './menu'

export type Placement = 'below-left' | 'below-right' | 'above-left' | 'above-right' | 'auto-left' | 'auto-right'

type Side = 'below' | 'above'
type Edge = 'left' | 'right'

const triggerProps = (open: Sig<boolean>) => ({ ...popupTrigger(open), onClick: open.toggle() })

export interface DropdownProps {
  trigger(press: ReturnType<typeof triggerProps>, open: Sig<boolean>): HTMLElement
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

const initialPosition = (anchor: HTMLElement, placement: Placement, width?: string): Placed => {
  const anchorRect = anchor.getBoundingClientRect()
  const side: Side = placement.startsWith('above') ? 'above' : 'below'
  return {
    left: Math.max(MARGIN, anchorRect.left),
    top: side === 'below' ? `${anchorRect.bottom + GAPS.below}px` : 'auto',
    bottom: side === 'above' ? `${innerHeight - anchorRect.top + GAPS.above}px` : 'auto',
    maxHeight: roomOf(anchor)[side],
    width: widthOf(anchor, width),
  }
}

export const dropdown = ({ trigger, items, placement = 'below-left', keepFocus = false, class: extra, menuClass, flat, width, open = sig(false) }: DropdownProps) => {
  const close = () => open.set(false)
  const anchor: HTMLElement = div(
    { class: ['relative flex min-w-0', extra], onMouseDown: keepFocus ? preventThen() : undefined },
    trigger(triggerProps(open), open),
    show(open, () => {
      const placed = sig<Placed>(initialPosition(anchor, placement, width))
      const update = (node: HTMLElement) => placed.set(positionOf(anchor, node, placement, width))
      return portal(
        document.body,
        popover(
          close,
          {
            flat,
            placed: 'fixed',
            'data-dropdown-layer': '',
            class: [width ? 'overflow-y-auto' : 'w-max max-w-80 overflow-y-auto', menuClass],
            style: () => {
              const current = placed.get()
              return {
                left: `${current.left}px`,
                top: current.top,
                bottom: current.bottom,
                width: current.width,
                maxWidth: MAX_WIDTH,
                maxHeight: current.maxHeight === undefined ? undefined : `${current.maxHeight}px`,
              }
            },
            onMount: node => {
              update(node)
              onRaf(() => update(node), node)
              resizeObserver(node, () => update(node))
              const stops = [
                onWindow(node, 'resize', () => update(node)),
                onDocument(
                  node,
                  'scroll',
                  ({ target }) => {
                    if (target instanceof Node && node.contains(target)) return
                    update(node)
                  },
                  { capture: true, passive: true },
                ),
              ]
              return () => disposeAll(stops)
            },
          },
          ...items(close),
        ),
      )
    }),
  )
  return anchor
}
