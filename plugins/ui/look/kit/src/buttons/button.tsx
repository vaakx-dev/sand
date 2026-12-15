import { withProps, content, type Props, type Value, type Child, type ClassValue } from '../live'
import { focusRing, placeLook, type Surface } from '../surface'
import { read } from '@sand/reactive'
import { icon } from '../icons/lucide'

type Size = 'sm' | 'md' | 'lg'

const controlSizes: Record<Size, string> = {
  sm: 'ui-pill ui-touch-target h-6 px-2 text-xs touch:min-h-8 touch:px-3',
  md: 'ui-control ui-touch-target h-8 px-3 text-sm touch:min-h-8',
  lg: 'ui-control ui-touch-target h-8 px-3 text-sm touch:min-h-10',
}

export type ButtonProps = Props<HTMLButtonElement> & { size?: Size; type?: 'button' | 'submit' | 'reset' }
export type ToggleProps = ButtonProps & { active?: Value<boolean>; surface?: Surface }
type QuietProps = ToggleProps & { strong?: boolean }

export const plainButton = ({ class: extra, ...props }: Props<HTMLButtonElement>, ...children: Child[]) =>
  withProps(props, ['cursor-pointer disabled:pointer-events-none disabled:text-neutral-500', focusRing, extra], attrs => (
    <button type="button" {...attrs}>
      {content(children)}
    </button>
  ))

export const controlButton = (tone: ClassValue, { size = 'md', class: extra, ...props }: ButtonProps, ...children: Child[]) =>
  plainButton(
    {
      ...props,
      class: [
        'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap text-sm transition-colors duration-150',
        controlSizes[size],
        tone,
        extra,
      ],
    },
    ...children,
  )

export const rowButton = ({ class: extra, ...props }: Props<HTMLButtonElement>, ...children: Child[]) =>
  plainButton({ ...props, class: ['flex w-full min-w-0 items-center text-left', extra] }, ...children)

const actionTones = {
  primary: 'border border-transparent font-medium bg-accent-500 text-accent-950 hover:bg-accent-400 disabled:bg-neutral-700',
  secondary: 'border border-neutral-700 bg-neutral-800 font-medium text-neutral-100 hover:bg-neutral-700 disabled:bg-neutral-800',
  danger: 'border border-transparent font-semibold bg-accent-500 text-accent-950 hover:bg-accent-400 disabled:bg-neutral-700',
}

export const primaryAction = (props: ButtonProps, ...children: Child[]) => controlButton(actionTones.primary, props, ...children)

export const secondaryAction = (props: ButtonProps, ...children: Child[]) => controlButton(actionTones.secondary, props, ...children)

export const dangerAction = (props: ButtonProps, ...children: Child[]) => controlButton(actionTones.danger, props, ...children)

export const quietButton = ({ active = false, surface, strong = false, ...props }: QuietProps, ...children: Child[]) =>
  controlButton(placeLook(active, surface, strong ? 'font-medium text-neutral-100' : undefined), props, ...children)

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

type NamedButton = Omit<ToggleProps, 'title'> & { title?: string }

export const closeButton = ({ title = 'Close', size = 'md', ...props }: NamedButton) =>
  iconButton({ ...props, size, title, 'aria-label': title }, icon('x', size))

export const backButton = ({ title = 'Back', ...props }: NamedButton) => iconButton({ ...props, title, 'aria-label': title }, icon('back'))

export const roundButton = ({ class: extra, ...props }: Props<HTMLButtonElement>, ...children: Child[]) =>
  plainButton(
    { ...props, class: ['ui-round-action ui-touch-target inline-flex shrink-0 items-center justify-center rounded-full transition-colors', extra] },
    ...children,
  )

export const quoteButton = ({ class: extra, ...props }: Props<HTMLButtonElement>, text: string) =>
  plainButton(
    { ...props, class: ['flex min-w-0 gap-3 rounded-md text-left text-neutral-400 hover:text-neutral-100', extra] },
    <span className="w-1 shrink-0 rounded-full bg-neutral-700" />,
    <span className="min-w-0 line-clamp-3 whitespace-pre-wrap wrap-anywhere">{text}</span>,
  )

export const toggleSwitch = ({ on, ...props }: Props<HTMLButtonElement> & { on: Value<boolean> }) =>
  withProps(
    props,
    [
      'ui-switch ui-touch-target group inline-flex shrink-0 items-center cursor-pointer disabled:pointer-events-none disabled:opacity-40',
      () => (read(on) ? 'justify-end' : 'justify-start'),
    ],
    attrs => (
      <button type="button" role="switch" aria-checked={read(on)} {...attrs}>
        <span className="ui-switch-thumb" />
      </button>
    ),
  )
type FloatProps = Props<HTMLButtonElement> & { size?: 'sm' | 'md' }

export const floatButton = ({ size = 'md', class: extra, ...props }: FloatProps, ...children: Child[]) =>
  plainButton(
    {
      ...props,
      class: [
        'inline-flex shrink-0 items-center justify-center rounded-full bg-neutral-800 text-neutral-400 shadow-lg transition-colors hover:bg-neutral-700 hover:text-neutral-100',
        size === 'sm' ? 'h-8 w-8' : 'h-10 w-10',
        extra,
      ],
    },
    ...children,
  )
