import { errorMessage } from '@sand/util'
import { derive, div, dynamicChild, show, sig, type Child } from '@vaakx-dev/vrui'
import { linkButton, primaryAction, quietButton } from '../buttons/button'
import { errorText } from '../notes/notes'
import { pageSection } from '../rows/section'
import { emptyState } from '../states/states'
import { textArea } from './field'

export interface EditableProps {
  title?: string
  note?: Child
  text(): string | undefined
  view(text: string): Child
  empty: Child
  save(text: string): Promise<unknown>
  onEdit?(): void
  rows?: number
  maxLength: number
  placeholder: string
}

export const editable = (props: EditableProps) => {
  const editing = sig(false)
  const draft = sig('')
  const saving = sig(false)
  const failure = sig('')
  const start = () => {
    props.onEdit?.()
    draft.set(props.text() ?? '')
    failure.set('')
    editing.set(true)
  }
  const save = () => {
    saving.set(true)
    props
      .save(draft.get())
      .then(
        () => editing.set(false),
        error => failure.set(errorMessage(error)),
      )
      .finally(() => saving.set(false))
  }
  const editor = () =>
    div(
      { class: 'flex flex-col gap-2' },
      textArea({ bindValue: draft, rows: props.rows ?? 6, maxLength: props.maxLength, placeholder: props.placeholder, 'aria-label': props.title ?? props.placeholder, onMount: node => node.focus() }),
      show(
        () => Boolean(failure.get()),
        () => errorText(() => failure.get()),
      ),
      div(
        { class: 'flex justify-end gap-2' },
        quietButton({ size: 'sm', onClick: () => editing.set(false) }, 'Cancel'),
        primaryAction({ size: 'sm', disabled: () => saving.get() || draft.get() === (props.text() ?? ''), onClick: save }, 'Save'),
      ),
    )
  const written = derive(() => props.text()?.trim())
  const writtenView = (text: string | undefined) => {
    if (text === undefined) return null
    return text ? div({ class: 'text-sm text-neutral-100' }, props.view(text)) : emptyState({ text: props.empty })
  }
  const shown = () => dynamicChild(written, writtenView)
  return pageSection(
    {
      title: props.title,
      note: props.note,
      action: show(
        () => !editing.get(),
        () => linkButton({ class: 'text-sm', onClick: start }, 'Edit'),
      ),
    },
    dynamicChild(editing, open => (open ? editor() : shown())),
  )
}
