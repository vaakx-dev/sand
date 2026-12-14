import { input, label, textarea, type Child, type Props } from '@vaakx-dev/vrui'
import { paneHead } from '../heads/page-head'
import { icon } from '../icons/lucide'

const inputSizes = { sm: 'h-8 text-sm touch:min-h-8 touch:text-base', md: 'h-10 text-base' }

const fieldLook = 'ui-input w-full min-w-0 px-3 text-neutral-100 outline-none placeholder:text-neutral-500'

export type TextAreaProps = Props<HTMLTextAreaElement> & { bindValue: NonNullable<Props<HTMLTextAreaElement>['bindValue']>; rows?: number }

export const textInput = ({ class: extra, ...props }: Props<HTMLInputElement>, size: keyof typeof inputSizes = 'sm') =>
  input({
    autocomplete: 'off',
    spellcheck: false,
    ...props,
    class: [fieldLook, inputSizes[size], extra],
  })

export const textArea = ({ rows = 4, class: extra, ...props }: TextAreaProps) =>
  textarea({
    autocomplete: 'off',
    rows,
    ...props,
    class: [fieldLook, 'block resize-none py-2 text-base leading-relaxed md:text-sm touch:text-base', extra],
  })

const searchInput = ({ class: extra, ...props }: Props<HTMLInputElement>, size?: string) =>
  input({
    enterKeyHint: 'search',
    autocomplete: 'off',
    spellcheck: false,
    ...props,
    class: ['min-w-0 flex-1 bg-transparent text-base text-neutral-100 outline-none placeholder:text-neutral-500', size, extra],
  })

export const searchField = (props: Props<HTMLInputElement>) =>
  label(
    { class: 'ui-input flex h-8 min-w-0 flex-1 items-center gap-2 px-3 text-neutral-500 touch:min-h-8' },
    icon('search', 'md'),
    searchInput(props, 'md:text-sm touch:text-base'),
  )

export const searchLine = (props: Props<HTMLInputElement>) =>
  label({ class: 'flex h-12 min-w-0 flex-1 items-center gap-3 text-neutral-500' }, icon('search', 'md'), searchInput(props))

export const searchRow = (props: Props<HTMLInputElement>, lead?: Child) => paneHead({ led: Boolean(lead) }, lead ?? null, searchField(props))
