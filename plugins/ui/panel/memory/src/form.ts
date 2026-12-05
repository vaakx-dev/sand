import { type Entry, type EntryKind, type EntryPut, markdownLimit } from '@sand/memory/contract'
import type { Choice, Kit } from '@sand/ui-kit/contract'
import { div, sig } from '@vaakx-dev/vrui'

interface FormParts {
  kit: Kit
  initial?: Entry
  onSave(entry: EntryPut): Promise<boolean>
  onCancel(): void
}

const KIND_CHOICES: Choice<EntryKind>[] = [
  { value: 'rule', label: 'Rule' },
  { value: 'decision', label: 'Decision' },
  { value: 'pointer', label: 'Pointer' },
  { value: 'observation', label: 'Note' },
]

const TOPIC_LIMIT = 40

const entryForm = ({ kit, initial, onSave, onCancel }: FormParts) => {
  const kind = sig<EntryKind>(initial?.kind ?? 'rule')
  const topic = sig(initial?.topic ?? '')
  const text = sig(initial?.text ?? '')
  const saving = sig(false)

  const canSave = () => !saving.get() && topic.get().trim().length > 0 && text.get().trim().length > 0

  const submit = async () => {
    if (!canSave()) return
    saving.set(true)
    try {
      const done = await onSave({
        ...(initial && { id: initial.id }),
        kind: kind.get(),
        topic: topic.get().trim(),
        text: text.get().trim(),
      })
      if (done) onCancel()
    } finally {
      saving.set(false)
    }
  }

  return div(
    {
      class: 'flex min-w-0 flex-col gap-3 rounded-lg bg-neutral-900/60 p-3 ring-1 ring-neutral-800',
      onKeyDown: event => {
        if (event.key === 'Escape') onCancel()
      },
    },
    kit.field({ label: 'Kind' }, kit.segmented(KIND_CHOICES, kind, value => kind.set(value), { label: 'Entry kind', fill: true })),
    kit.field(
      { label: 'Topic' },
      kit.textInput({
        bindValue: topic,
        maxLength: TOPIC_LIMIT,
        placeholder: 'e.g. deploys, auth, style',
      }),
    ),
    kit.field(
      { label: 'Memory' },
      kit.textArea({
        bindValue: text,
        rows: 3,
        maxLength: markdownLimit,
        placeholder: 'What should stay true across threads?',
      }),
    ),
    div(
      { class: 'flex items-center justify-end gap-2' },
      kit.secondaryAction({ size: 'sm', onClick: onCancel }, 'Cancel'),
      kit.primaryAction({ size: 'sm', disabled: () => !canSave(), onClick: () => void submit() }, initial ? 'Save' : 'Add'),
    ),
  )
}

export { entryForm }
