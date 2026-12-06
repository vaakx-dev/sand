import { type Entry, type EntryKind, markdownLimit } from '@sand/memory/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { div, sig, span, type Sig } from '@vaakx-dev/vrui'
import type { MemoryDraft } from './store'

interface EditorParts {
  kit: Kit
  topics: string[]
  initial?: Entry
  onSave(entry: MemoryDraft): Promise<boolean>
  onDelete?: () => Promise<boolean>
  onCancel(): void
}

const TOPIC_LIMIT = 40
const DEFAULT_KIND: EntryKind = 'observation'

const topicChips = (kit: Kit, topics: string[], selected: Sig<string>) => {
  if (!topics.length) return null
  return div(
    { class: 'flex flex-wrap gap-1' },
    ...topics.map(topic =>
      kit.chipButton(
        {
          active: () => selected.get().trim() === topic,
          'data-topic-choice': topic,
          onClick: () => selected.set(topic),
        },
        topic,
      ),
    ),
  )
}

const inlineEditor = ({ kit, topics, initial, onSave, onDelete, onCancel }: EditorParts) => {
  const topic = sig(initial?.topic ?? topics[0] ?? '')
  const text = sig(initial?.text ?? '')
  const busy = sig(false)

  const canSave = () => !busy.get() && topic.get().trim().length > 0 && text.get().trim().length > 0

  const submit = async () => {
    if (!canSave()) return
    busy.set(true)
    try {
      const done = await onSave({
        ...(initial && { id: initial.id }),
        kind: initial?.kind ?? DEFAULT_KIND,
        topic: topic.get().trim(),
        text: text.get().trim(),
      })
      if (done) onCancel()
    } finally {
      busy.set(false)
    }
  }

  const remove = async () => {
    if (!onDelete || busy.get()) return
    busy.set(true)
    try {
      const done = await onDelete()
      if (done) onCancel()
    } finally {
      busy.set(false)
    }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onCancel()
      return
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      void submit()
    }
  }

  return div(
    {
      'data-part': initial ? 'note-edit-row' : 'note-add-row',
      class: [
        'flex min-w-0 flex-col gap-2 rounded-lg bg-neutral-900/80 p-3',
        initial ? 'my-1' : 'mb-3',
      ],
      onKeyDown,
    },
    topicChips(kit, topics, topic),
    kit.textInput({
      bindValue: topic,
      maxLength: TOPIC_LIMIT,
      placeholder: 'Topic',
      'aria-label': 'Topic',
      'data-input': initial ? 'note-edit-topic' : 'note-add-topic',
    }),
    kit.textArea({
      bindValue: text,
      rows: 2,
      maxLength: markdownLimit,
      placeholder: 'Memory',
      'aria-label': initial ? 'Edit memory' : 'New memory',
      'data-input': initial ? 'note-edit-text' : 'note-add-text',
    }),
    div(
      { class: 'flex items-center justify-between gap-2' },
      onDelete
        ? kit.quietButton(
            {
              size: 'sm',
              class: 'text-danger-400 hover:text-danger-400',
              disabled: () => busy.get(),
              'data-action': 'delete',
              onClick: () => void remove(),
            },
            'Delete',
          )
        : span(),
      div(
        { class: 'flex items-center gap-1.5' },
        kit.quietButton(
          { size: 'sm', disabled: () => busy.get(), 'data-action': 'cancel', onClick: onCancel },
          'Cancel',
        ),
        kit.primaryAction(
          { size: 'sm', disabled: () => !canSave(), 'data-action': initial ? 'save' : 'confirm-add', onClick: () => void submit() },
          initial ? 'Save' : 'Add',
        ),
      ),
    ),
  )
}

export { inlineEditor }
