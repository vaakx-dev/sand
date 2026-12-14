import { colorVar, div, span, type ClassValue } from '@vaakx-dev/vrui'
import { layer } from '../layer'

const dockFadeBg = () => {
  const bg = colorVar('neutral', 900)
  return `linear-gradient(to top, ${bg} 0px, ${bg} calc(var(--dock-h, 0px) - 0.25rem), color-mix(in srgb, ${bg} 75%, transparent) calc(var(--dock-h, 0px) + 0.375rem), color-mix(in srgb, ${bg} 28%, transparent) calc(var(--dock-h, 0px) + 1rem), transparent 100%)`
}

export const dockFade = () =>
  div({
    'data-fade': 'bottom',
    class: [layer.sticky, 'anchor-none pointer-events-none sticky bottom-0'],
    style: { height: 'calc(var(--dock-h, 0px) + 1.75rem)', background: dockFadeBg() },
  })

export const topFade = () =>
  div({
    'data-fade': 'top',
    class: [layer.sticky, 'anchor-none pointer-events-none sticky top-0 -mb-4 h-4'],
    style: { background: `linear-gradient(to bottom, ${colorVar('neutral', 900)}, transparent)` },
  })

export const scrollFade = (extra: ClassValue) =>
  span({
    'data-fade': '',
    class: ['pointer-events-none absolute inset-x-0 bottom-0 h-8', extra],
    style: { background: `linear-gradient(to top, ${colorVar('neutral', 950)}, transparent)` },
  })
