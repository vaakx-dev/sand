import { div, read, type Child, type ClassValue, type MaybeReactive } from '@vaakx-dev/vrui'
import { controlButton } from '../buttons/button'

export interface Choice<T> {
  value: T
  label: string
  title?: string
  disabled?: boolean
  mark?: Child
}

export interface SegmentedOptions {
  label?: string
  inset?: boolean
  fill?: boolean
  class?: ClassValue
}

const picked = 'ui-segment-active'

export const segmented = <T>(choices: Choice<T>[], active: MaybeReactive<T | undefined>, choose: (value: T) => void, { label, fill = false, class: extra }: SegmentedOptions = {}) =>
  div(
    {
      class: ['ui-control ui-segmented flex min-h-10 flex-wrap items-center gap-px sm:min-h-8 touch:min-h-10', extra],
      role: 'radiogroup',
      ...(label && { 'aria-label': label }),
    },
    choices.map(choice =>
      controlButton(
        ['min-h-8 gap-1.5 text-xs font-medium text-neutral-400 hover:text-neutral-100 sm:min-h-0', () => (read(active) === choice.value ? picked : '')],
        {
          size: 'sm',
          role: 'radio',
          'aria-checked': () => String(read(active) === choice.value),
          ...(choice.title && { title: choice.title }),
          ...(choice.disabled && { disabled: true }),
          ...(fill && { class: 'flex-1' }),
          onClick: () => choose(choice.value),
        },
        choice.label,
        choice.mark ?? null,
      ),
    ),
  )
