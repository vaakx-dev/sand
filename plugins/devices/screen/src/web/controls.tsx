import { resolve, useComputed, type ReactiveValue } from '@sand/reactive'
import { Icon } from '@sand/ui'
import { Camera, Eye, Expand, ExternalLink, X, Trash2, RefreshCw, Smartphone } from 'lucide'
import { type ReactNode } from 'react'
type MaybeReactive<T> = T | ReactiveValue<T>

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

const icons = { camera: Camera, eye: Eye, expand: Expand, external: ExternalLink, x: X, trash: Trash2, reload: RefreshCw, smartphone: Smartphone }

export function ToolIcon({
  name,
  title,
  active,
  onClick,
  'aria-label': aria,
}: {
  name: keyof typeof icons
  title: string
  active?: () => boolean
  onClick(): void
  'aria-label'?: string
}) {
  const pressed = useComputed(() => active?.())
  return (
    <button
      type="button"
      title={title}
      aria-label={aria ?? title}
      aria-pressed={pressed}
      onClick={onClick}
      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-neutral-800 ${pressed ? 'bg-neutral-800 text-neutral-100' : 'text-neutral-400'}`}
    >
      <Icon node={icons[name]} size={14} />
    </button>
  )
}

function ActionButton({ label, title, ariaLabel, disabled, tone = 'control', grow, compact, onClick }: ActionButtonProps) {
  return (
    <button
      type="button"
      title={useComputed(() => resolve(title))}
      aria-label={ariaLabel}
      disabled={useComputed(() => resolve(disabled))}
      className={`inline-flex h-6 items-center justify-center rounded text-xs leading-none font-medium disabled:opacity-40 ${compact ? 'min-w-0 px-1' : 'px-2'} ${BUTTON_TONE[tone]} ${grow ? 'flex-1' : 'shrink-0'}`}
      onClick={onClick}
    >
      {useComputed(() => resolve(label))}
    </button>
  )
}
const actionButton = (props: ActionButtonProps) => (
  <ActionButton key={props.ariaLabel ?? (typeof props.label === 'string' ? props.label : undefined)} {...props} />
)
const toggleButton = (label: string, active: () => boolean, onClick: () => void) => <Toggle key={label} label={label} active={active} onClick={onClick} />
function Toggle({ label, active, onClick }: { label: string; active(): boolean; onClick(): void }) {
  const selected = useComputed(active)
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={`inline-flex h-6 shrink-0 items-center justify-center rounded px-2 text-xs leading-none font-medium ${selected ? 'bg-neutral-100 text-neutral-900' : 'ui-control text-neutral-200'}`}
      onClick={onClick}
    >
      {label}
    </button>
  )
}

function TextField({ placeholder, ariaLabel, value, grow = true, onInput, onEnter }: TextFieldProps) {
  return (
    <input
      type="text"
      placeholder={placeholder}
      aria-label={ariaLabel}
      value={useComputed(() => resolve(value))}
      className={`ui-input h-6 rounded px-2 text-xs text-neutral-100 ${grow ? 'min-w-0 flex-1' : 'w-20 shrink-0'}`}
      onChange={event => onInput(event.currentTarget.value)}
      onKeyDown={event => {
        if (event.key === 'Enter') onEnter?.()
      }}
    />
  )
}
const textField = (props: TextFieldProps) => <TextField {...props} />
function InfoCard({ label, detail, action, mono }: { label: MaybeReactive<string>; detail: MaybeReactive<string>; action: ReactNode; mono: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border border-neutral-800 bg-neutral-900 px-2 py-1.5 text-left">
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs text-neutral-400">{useComputed(() => resolve(label))}</p>
        <p className={`truncate text-xs text-neutral-100 ${mono ? 'font-mono' : ''}`}>{useComputed(() => resolve(detail))}</p>
      </div>
      {action}
    </div>
  )
}
const infoCard = (label: MaybeReactive<string>, detail: MaybeReactive<string>, action: ReactNode, mono = false) => (
  <InfoCard {...{ label, detail, action, mono }} />
)
export { actionButton, infoCard, textField, toggleButton, type ActionButtonProps, type TextFieldProps }
