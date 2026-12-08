import type { Child, Props } from '@vaakx-dev/vrui'
import { plainButton } from './button'

export const roundButton = ({ class: extra, ...props }: Props<HTMLButtonElement>, ...children: Child[]) =>
  plainButton(
    {
      ...props,
      class: ['ui-round-action ui-touch-target inline-flex shrink-0 items-center justify-center rounded-full transition-colors', extra],
    },
    ...children,
  )
