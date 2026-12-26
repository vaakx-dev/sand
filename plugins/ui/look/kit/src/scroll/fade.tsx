import { floatButton } from '../buttons/button'
import { layer } from '../layer'
import type { Sig } from '@sand/reactive'
import { icon } from '../icons/lucide'
import { live } from '../live'

const bg = 'var(--sand-color-neutral-900)'
const fade = `linear-gradient(to top, ${bg} 0px, ${bg} calc(var(--dock-h, 0px) - 0.25rem), color-mix(in srgb, ${bg} 75%, transparent) calc(var(--dock-h, 0px) + 0.375rem), color-mix(in srgb, ${bg} 28%, transparent) calc(var(--dock-h, 0px) + 1rem), transparent 100%)`

export const dockFade = (ref: React.Ref<HTMLDivElement>) => (
  <div
    ref={ref}
    data-fade="bottom"
    className={`${layer.sticky} anchor-none pointer-events-none sticky bottom-0`}
    style={{ height: 'calc(var(--dock-h, 0px) + 1.75rem)', background: fade }}
  />
)
export const topFade = () => (
  <div
    data-fade="top"
    className={`${layer.sticky} anchor-none pointer-events-none sticky top-0 -mb-4 h-4`}
    style={{ background: `linear-gradient(to bottom, ${bg}, transparent)` }}
  />
)

export const jumpButton = (shown: Sig<boolean>, jump: () => void) =>
  live(() => (
    <div
      className={`${layer.sticky} pointer-events-none absolute inset-0 flex flex-col items-center justify-end pb-3`}
      data-fade="jump"
      style={{ bottom: 'var(--dock-h, 0px)' }}
      hidden={!shown.get()}
    >
      {floatButton({ size: 'sm', title: 'Jump to latest', 'aria-label': 'Jump to latest', class: 'pointer-events-auto', onClick: jump }, icon('down'))}
    </div>
  ))
