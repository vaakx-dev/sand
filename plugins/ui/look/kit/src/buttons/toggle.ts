import { button, read, span, type MaybeReactive, type Props } from '@vaakx-dev/vrui'
import { focusRing } from '../surface'

export const toggleSwitch = ({ on, class: extra, ...props }: Props<HTMLButtonElement> & { on: MaybeReactive<boolean> }) =>
  button(
    {
      type: 'button',
      role: 'switch',
      'aria-checked': () => String(read(on)),
      ...props,
      class: [
        'ui-switch ui-touch-target group inline-flex shrink-0 items-center cursor-pointer disabled:pointer-events-none disabled:opacity-40',
        focusRing,
        () => (read(on) ? 'justify-end' : 'justify-start'),
        extra,
      ],
    },
    span({ class: 'ui-switch-thumb' }),
  )
