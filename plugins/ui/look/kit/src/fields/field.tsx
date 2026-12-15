import { read, type Sig } from '@sand/reactive'
import { withProps, content, live, type Child, type Props, type Value } from '../live'
import { icon } from '../icons/lucide'

const sizes = { sm: 'h-8 text-sm touch:min-h-8 touch:text-base', md: 'h-10 text-base' }
const fieldLook = 'ui-input w-full min-w-0 px-3 text-neutral-100 outline-none placeholder:text-neutral-500'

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
  look: string,
  render: (props: React.InputHTMLAttributes<T> & React.RefAttributes<T>) => React.ReactNode,
) {
  return withProps(props, look, attrs =>
    render({
      ...attrs,
      autoComplete: autocomplete,
      spellCheck: spellcheck,
      ...(bindValue && { value: bindValue.get(), onChange: (event: React.ChangeEvent<T>) => bindValue.set(event.currentTarget.value) }),
    }),
  )
}

export const textInput = (props: Entry<HTMLInputElement>, size: keyof typeof sizes = 'sm') =>
  entry(props, `${fieldLook} ${sizes[size]}`, attrs => <input {...attrs} />)

export const textArea = (props: Entry<HTMLTextAreaElement>) =>
  entry(props, `${fieldLook} block resize-none py-2 text-base leading-relaxed md:text-sm touch:text-base`, attrs => <textarea rows={4} {...attrs} />)

export const searchField = (props: Entry<HTMLInputElement>) => (
  <label className="ui-input flex h-8 min-w-0 flex-1 items-center gap-2 px-3 text-neutral-500 touch:min-h-8">
    {icon('search')}
    {entry(
      props,
      'min-w-0 flex-1 bg-transparent text-base text-neutral-100 outline-none placeholder:text-neutral-500 md:text-sm touch:text-base',
      attrs => (
        <input enterKeyHint="search" {...attrs} />
      ),
    )}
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
