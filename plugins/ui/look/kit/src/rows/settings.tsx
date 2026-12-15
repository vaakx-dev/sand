import { read, type Sig } from '@sand/reactive'
import { Fragment } from 'react'
import { controlButton, rowButton } from '../buttons/button'
import { textInput } from '../fields/field'
import { classes, live, type Child, type ClassValue, type Value } from '../live'
import { choiceCheck } from '../menus/menu-item'
import { placeLook } from '../surface'

export interface Choice<T> {
  value: T
  label: string
  title?: string
  disabled?: boolean
  mark?: Child
}

interface SegmentedOptions {
  label?: string
  inset?: boolean
  fill?: boolean
  class?: ClassValue
}

export const segmented = <T,>(
  choices: Choice<T>[],
  active: Value<T | undefined>,
  choose: (value: T) => void,
  { label, fill, class: extra }: SegmentedOptions = {},
) =>
  live(() => (
    <div role="radiogroup" aria-label={label} className={classes('ui-control ui-segmented flex min-h-8 flex-wrap items-center gap-px', extra)}>
      {choices.map(choice => {
        const picked = read(active) === choice.value
        return (
          <Fragment key={choice.label}>
            {controlButton(
              ['min-h-6 gap-1.5 text-xs font-medium text-neutral-400 hover:text-neutral-100 sm:min-h-0', picked && 'ui-segment-active'],
              {
                size: 'sm',
                role: 'radio',
                'aria-checked': picked,
                title: choice.title,
                disabled: choice.disabled,
                class: fill && 'flex-1',
                onClick: () => choose(choice.value),
              },
              choice.label,
              choice.mark,
            )}
          </Fragment>
        )
      })}
    </div>
  ))

type ListChoice<T> = Choice<T> & { input?: { value: Sig<string>; placeholder: string } }
export const choiceList = <T,>(choices: ListChoice<T>[], active: Value<T | undefined>, choose: (value: T) => void, label: string) =>
  live(() => (
    <div role="radiogroup" aria-label={label} className="flex flex-col">
      {choices.map(({ value, title, disabled, mark, label, input }) => {
        const picked = read(active) === value
        return (
          <Fragment key={label}>
            {rowButton(
              {
                role: 'radio',
                'aria-checked': picked,
                title,
                disabled,
                class: ['ui-control h-8 gap-2 px-2 text-sm transition-colors', placeLook(picked)],
                onClick: () => choose(value),
              },
              <span className="min-w-0 flex-1 truncate">{label}</span>,
              mark,
              choiceCheck(picked),
            )}
            {input &&
              picked &&
              textInput({ bindValue: input.value, placeholder: input.placeholder, 'aria-label': input.placeholder, class: 'my-1', autofocus: true })}
          </Fragment>
        )
      })}
    </div>
  ))
