import { button, type Child, type ClassValue, type MaybeReactive, type Props } from '@vaakx-dev/vrui'
import { focusRing, placeLook, type Surface } from '../surface'

type Size = 'sm' | 'md' | 'lg'

const controlSizes: Record<Size, string> = {
  sm: 'ui-pill ui-touch-target h-6 px-2 text-xs touch:min-h-8 touch:px-3',
  md: 'ui-control ui-touch-target h-8 px-3 text-sm touch:min-h-8',
  lg: 'ui-control ui-touch-target h-8 px-3 text-sm touch:min-h-10',
}

export type ButtonProps = Props<HTMLButtonElement> & { size?: Size }
export type ToggleProps = ButtonProps & { active?: MaybeReactive<boolean>; surface?: Surface }
export type QuietProps = ToggleProps & { strong?: boolean }

export const plainButton = ({ class: extra, ...props }: Props<HTMLButtonElement>, ...children: Child[]) =>
  button(
    {
      type: 'button',
      ...props,
      class: ['cursor-pointer disabled:pointer-events-none disabled:text-neutral-500', focusRing, extra],
    },
    ...children,
  )

export const controlButton = (tone: ClassValue, { size = 'md', class: extra, ...props }: ButtonProps, ...children: Child[]) =>
  plainButton(
    {
      ...props,
      class: ['inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap text-sm transition-colors duration-150', controlSizes[size], tone, extra],
    },
    ...children,
  )

export const rowButton = ({ class: extra, ...props }: Props<HTMLButtonElement>, ...children: Child[]) =>
  plainButton({ ...props, class: ['flex w-full min-w-0 items-center text-left', extra] }, ...children)

export const actionTones = {
  primary: 'border border-transparent font-medium bg-accent-500 text-accent-950 hover:bg-accent-400 disabled:bg-neutral-700',
  secondary: 'border border-neutral-700 bg-neutral-800 font-medium text-neutral-100 hover:bg-neutral-700 disabled:bg-neutral-800',
  danger: 'border border-transparent font-semibold bg-accent-500 text-accent-950 hover:bg-accent-400 disabled:bg-neutral-700',
}

export const primaryAction = (props: ButtonProps, ...children: Child[]) => controlButton(actionTones.primary, props, ...children)

export const secondaryAction = (props: ButtonProps, ...children: Child[]) => controlButton(actionTones.secondary, props, ...children)

export const dangerAction = (props: ButtonProps, ...children: Child[]) => controlButton(actionTones.danger, props, ...children)

export const quietButton = ({ active = false, surface, strong = false, ...props }: QuietProps, ...children: Child[]) =>
  controlButton(placeLook(active, surface, strong ? 'font-medium text-neutral-100' : undefined), props, ...children)

export const navButton = ({ size = 'md', active = false, surface, class: extra, ...props }: ToggleProps, ...children: Child[]) =>
  plainButton(
    {
      ...props,
      class: [
        'ui-control ui-touch-target flex min-w-0 items-center gap-2 px-2 font-medium transition-colors duration-150',
        size === 'lg' ? 'h-8 text-sm touch:min-h-8' : 'h-8 text-sm',
        placeLook(active, surface),
        extra,
      ],
    },
    ...children,
  )

export const iconButton = ({ size = 'md', active = false, surface, class: extra, ...props }: ToggleProps, ...children: Child[]) =>
  plainButton(
    {
      ...props,
      class: [
        'ui-pill ui-touch-target inline-flex shrink-0 items-center justify-center transition-colors duration-150',
        size === 'sm' ? 'h-6 w-6 touch:h-8 touch:w-8' : 'h-8 w-8 touch:h-10 touch:w-10',
        placeLook(active, surface),
        extra,
      ],
    },
    ...children,
  )

export const linkButton = ({ class: extra, ...props }: Props<HTMLButtonElement>, ...children: Child[]) =>
  plainButton({ ...props, class: ['ui-touch-target shrink-0 rounded-sm text-neutral-400 hover:text-neutral-100', extra] }, ...children)
