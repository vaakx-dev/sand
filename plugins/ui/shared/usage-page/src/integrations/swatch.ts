import { createElement } from 'react'
import type { Shade } from '../look'

export function swatch({ color, opacity }: Shade) {
  return createElement('span', { className: 'h-2 w-2 shrink-0 rounded', style: { backgroundColor: color, opacity } })
}
