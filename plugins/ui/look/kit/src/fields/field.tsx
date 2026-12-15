import { Input, TextArea } from '@sand/ui'
import { read, type Sig } from '@sand/reactive'
import { withProps, content, live, type Child, type Props, type Value } from '../live'
import { icon } from '../icons/lucide'

interface Entry<T extends HTMLInputElement | HTMLTextAreaElement> extends Props<T> {
  bindValue?: Sig<string>
  value?: Value<string>
  type?: string
  placeholder?: Value<string>
  autocomplete?: string
  spellcheck?: boolean
  readOnly?: Value<boolean>
  onInput?(event: Event): void
  onChange?(event: Event): void
  rows?: number
  maxLength?: number
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode']
}

function entry<T extends HTMLInputElement | HTMLTextAreaElement>(
  { bindValue, autocomplete = 'off', spellcheck = false, ...props }: Entry<T>,
  render: (props: React.InputHTMLAttributes<T> & React.RefAttributes<T>) => React.ReactNode,
) {
  return withProps(props, '', attrs =>
    render({
      ...attrs,
      autoComplete: autocomplete,
      spellCheck: spellcheck,
      ...(bindValue && { value: bindValue.get(), onChange: (event: React.ChangeEvent<T>) => bindValue.set(event.currentTarget.value) }),
    }),
  )
}

export const textInput = (props: Entry<HTMLInputElement>, size: 'sm' | 'md' = 'sm') =>
  entry(props, attrs => <Input appearance={size} {...attrs} />)

export const textArea = (props: Entry<HTMLTextAreaElement>) =>
  entry(props, attrs => <TextArea appearance="control" rows={4} {...attrs} />)

export const searchField = (props: Entry<HTMLInputElement>) => (
  <label className="ui-input flex h-8 min-w-0 flex-1 items-center gap-2 px-3 text-neutral-500 touch:min-h-8">
    {icon('search')}
    {entry(props, attrs => <Input appearance="search" enterKeyHint="search" {...attrs} />)}
  </label>
)

export const errorText = (text: Child) => <div className="text-sm wrap-anywhere whitespace-pre-wrap text-danger-400">{content(text)}</div>

export const field = ({ label, hint, error }: { label: Child; hint?: Child; error?: Value<string | undefined> }, control: Child) => (
  <label className="flex min-w-0 flex-col gap-1">
    <span className="text-xs text-neutral-500">{content(label)}</span>
    {content(control)}
    {hint && <span className="text-xs text-neutral-500">{content(hint)}</span>}
    {error && live(() => (read(error) ? errorText(read(error)) : null))}
  </label>
)
