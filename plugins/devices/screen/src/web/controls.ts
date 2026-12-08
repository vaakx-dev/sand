import { button, div, input, p, type Child, type MaybeReactive } from '@vaakx-dev/vrui'

interface ActionButtonProps {
  label: MaybeReactive<string>
  title?: MaybeReactive<string>
  ariaLabel?: string
  disabled?: MaybeReactive<boolean>
  tone?: 'control' | 'primary' | 'danger'
  grow?: boolean
  compact?: boolean
  onClick: () => void
}

interface TextFieldProps {
  placeholder: string
  ariaLabel: string
  value?: MaybeReactive<string>
  grow?: boolean
  onInput: (value: string) => void
  onEnter?: () => void
}

const BUTTON_TONE = {
  control: 'ui-control text-neutral-200',
  primary: 'bg-neutral-100 text-neutral-900',
  danger: 'ui-control text-danger-400',
} as const

const actionButton = ({ label, title, ariaLabel, disabled, tone = 'control', grow, compact, onClick }: ActionButtonProps) =>
  button(
    {
      type: 'button',
      title,
      'aria-label': ariaLabel,
      disabled,
      class: [
        'inline-flex h-6 items-center justify-center rounded text-xs leading-none font-medium disabled:opacity-40',
        compact ? 'min-w-0 px-1' : 'px-2',
        BUTTON_TONE[tone],
        grow ? 'flex-1' : 'shrink-0',
      ],
      onClick,
    },
    label,
  )

const toggleButton = (label: string, active: () => boolean, onClick: () => void) =>
  button(
    {
      type: 'button',
      class: () => [
        'inline-flex h-6 shrink-0 items-center justify-center rounded px-2 text-xs leading-none font-medium',
        active() ? 'bg-neutral-100 text-neutral-900' : 'ui-control text-neutral-200',
      ],
      onClick,
    },
    label,
  )

const textField = ({ placeholder, ariaLabel, value, grow = true, onInput, onEnter }: TextFieldProps) =>
  input({
    type: 'text',
    placeholder,
    'aria-label': ariaLabel,
    ...(value !== undefined && { value }),
    class: ['ui-input h-6 rounded px-2 text-xs text-neutral-100', grow ? 'min-w-0 flex-1' : 'w-20 shrink-0'],
    onInput: event => onInput((event.currentTarget as HTMLInputElement).value),
    onKeyDown: event => {
      if (event.key === 'Enter') onEnter?.()
    },
  })

const infoCard = (label: MaybeReactive<string>, detail: MaybeReactive<string>, action: Child, monoDetail = false) =>
  div(
    { class: 'flex items-center justify-between gap-2 rounded-md border border-neutral-800 bg-neutral-900 px-2 py-1.5 text-left' },
    div(
      { class: 'min-w-0 flex-1' },
      p({ class: 'truncate text-xs text-neutral-400' }, label),
      p({ class: ['truncate text-xs text-neutral-100', monoDetail && 'font-mono'] }, detail),
    ),
    action,
  )

const barRow = (...children: Child[]) =>
  div({ class: 'flex shrink-0 items-center justify-between gap-1 px-2 py-1' }, ...children)

const screenContainer = (child: Child) =>
  div({ class: 'flex min-h-0 flex-1 flex-col p-2 pb-1' }, child)

export { actionButton, barRow, infoCard, screenContainer, textField, toggleButton, type ActionButtonProps, type TextFieldProps }
