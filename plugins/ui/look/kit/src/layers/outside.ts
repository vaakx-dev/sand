import type { Value } from '../live'
import { listen, read } from '@sand/reactive'

const keepsOpen = '[data-menu-layer], [aria-haspopup][aria-expanded="true"]'

export const popupTrigger = (open: Value<boolean>) => ({
  'aria-haspopup': 'menu' as const,
  'aria-expanded': () => String(read(open)),
})

export const pressOpens = (open: Value<boolean>, toggle: () => void) => ({
  ...popupTrigger(open),
  onMouseDown: (event: MouseEvent) => {
    event.stopPropagation()
    event.preventDefault()
    toggle()
  },
  onClick: (click: MouseEvent) => {
    if (click.detail === 0) toggle()
  },
})

export const onPressOutside = (owner: Node, close: () => void, inside: Node[] = [owner]) =>
  listen(
    document,
    'pointerdown',
    ({ target }) => {
      if (target instanceof Element && (inside.some(node => node.contains(target)) || target.closest(keepsOpen))) return
      close()
    },
    { capture: true },
  )
