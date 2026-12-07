import { onPressOutside } from '../layers/outside'
import { dismissible } from '../layers/stack'
import { disposeAll, div, type Child, type Props } from '@vaakx-dev/vrui'
import { layer } from '../layer'
import { floatingEdge } from '../surface'

export const menuSeparator = () => div({ role: 'separator', class: 'h-2' })

export const popover = (close: () => void, { class: extra, onMount: mounted, flat = false, ...props }: Props<HTMLDivElement> & { flat?: boolean }, ...children: Child[]) =>
  div(
    {
      role: 'menu',
      ...props,
      class: [layer.menu, 'ui-panel absolute flex min-w-48 flex-col bg-neutral-950 p-1.5 animate-fade', !flat && floatingEdge, extra],
      onMount: node => {
        const stops = [dismissible(node, close), onPressOutside(node, close)]
        const unmount = mounted?.(node)
        return () => {
          disposeAll(stops)
          if (typeof unmount === 'function') unmount()
        }
      },
    },
    ...children,
  )
