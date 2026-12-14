import type { Shade } from '../look'
export function swatch({ color, opacity }: Shade) {
  const mark = document.createElement('span')
  Object.assign(mark.style, { width: '0.5rem', height: '0.5rem', flexShrink: 0, borderRadius: '0.25rem', backgroundColor: color, opacity })
  return mark
}
