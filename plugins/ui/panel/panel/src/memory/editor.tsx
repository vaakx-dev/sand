import { type Entry, type EntryKind, markdownLimit } from '@sand/memory/contract'
import { Button, Input, TextArea, useSandTheme } from '@sand/ui'
import { type KeyboardEvent, useState } from 'react'
import type { MemoryDraft } from './store'

export interface EditorProps {
  topics: string[]
  initial?: Entry
  onSave(entry: MemoryDraft): Promise<boolean>
  onDelete?: () => Promise<boolean>
  onCancel(): void
}

const TOPIC_LIMIT = 40
const DEFAULT_KIND: EntryKind = 'observation'

export function MemoryInlineEditor({ topics, initial, onSave, onDelete, onCancel }: EditorProps) {
  const { tokens } = useSandTheme()
  const [topic, setTopic] = useState(initial?.topic ?? topics[0] ?? '')
  const [text, setText] = useState(initial?.text ?? '')
  const [busy, setBusy] = useState(false)

  const canSave = !busy && topic.trim().length > 0 && text.trim().length > 0

  const submit = async () => {
    if (!canSave) return
    setBusy(true)
    try {
      const done = await onSave({
        ...(initial && { id: initial.id }),
        kind: initial?.kind ?? DEFAULT_KIND,
        topic: topic.trim(),
        text: text.trim(),
      })
      if (done) onCancel()
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!onDelete || busy) return
    setBusy(true)
    try {
      const done = await onDelete()
      if (done) onCancel()
    } finally {
      setBusy(false)
    }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onCancel()
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      void submit()
    }
  }

  return (
    <div
      data-part={initial ? 'note-edit-row' : 'note-add-row'}
      onKeyDown={onKeyDown}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: 12,
        margin: initial ? '4px 0' : '0 0 12px',
        borderRadius: 8,
        border: `1px solid ${tokens.borderColor}`,
        backgroundColor: tokens.backgroundElevated,
      }}
    >
      {topics.length > 0 ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {topics.map(choice => {
            const active = topic.trim() === choice
            return (
              <Button
                key={choice}
                size="sm"
                variant={active ? 'primary' : 'default'}
                data-topic-choice={choice}
                onClick={() => setTopic(choice)}
                style={{ borderRadius: 9999 }}
              >
                {choice}
              </Button>
            )
          })}
        </div>
      ) : null}
      <Input
        value={topic}
        onChange={event => setTopic(event.target.value)}
        maxLength={TOPIC_LIMIT}
        placeholder="Topic"
        aria-label="Topic"
        data-input={initial ? 'note-edit-topic' : 'note-add-topic'}
      />
      <TextArea
        value={text}
        onChange={event => setText(event.target.value)}
        rows={2}
        maxLength={markdownLimit}
        placeholder="Memory"
        aria-label={initial ? 'Edit memory' : 'New memory'}
        data-input={initial ? 'note-edit-text' : 'note-add-text'}
      />
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        {onDelete ? (
          <Button size="sm" variant="danger" disabled={busy} data-action="delete" onClick={() => void remove()}>
            Delete
          </Button>
        ) : (
          <span />
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Button size="sm" variant="ghost" disabled={busy} data-action="cancel" onClick={onCancel}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" disabled={!canSave} data-action={initial ? 'save' : 'confirm-add'} onClick={() => void submit()}>
            {initial ? 'Save' : 'Add'}
          </Button>
        </div>
      </div>
    </div>
  )
}
