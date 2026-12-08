import { div, event, type Child } from '@vaakx-dev/vrui'
import { floatingEdge } from '../surface'
import { scrim, type ScrimProps } from './scrim'

export type BottomSheetProps = ScrimProps

export const bottomSheet = ({ close, from, class: extra, ...props }: BottomSheetProps, ...children: Child[]) =>
  scrim(
    { close, from, class: 'items-end pt-12', 'data-menu-layer': '', onPointerDown: event(close, { self: true }) },
    div(
      { ...props, class: ['max-h-full w-full overflow-y-auto overscroll-contain rounded-t-xl bg-neutral-950 px-2 pt-2 pb-safe', floatingEdge, extra] },
      div({ 'aria-hidden': 'true', class: 'mx-auto mb-2 shrink-0 rounded-full bg-neutral-700', style: { width: '36px', height: '4px' } }),
      ...children,
    ),
  )
