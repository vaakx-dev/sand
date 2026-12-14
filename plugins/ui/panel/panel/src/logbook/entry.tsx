import type { Wire } from '@sand/devices-contract'
import { detailsLimit, logbookChange, logbookRemove, titleLimit, type Entry } from '@sand/logbook/contract'
import type { Markdown } from '@sand/markdown/contract'
import { Button, DomBridge, Icon, IconButton, Input, TextArea, useSandTheme } from '@sand/ui'
import type { Kit } from '@sand/ui-kit/contract'
import { errorMessage } from '@sand/util'
import { Pencil, Trash2 } from 'lucide'
import { type FormEvent, useCallback, useState } from 'react'
import { linkSource } from './links'

export interface FolderChoice {
  id: string
  name: string
}

export interface LogbookFocus {
  id: string
  mode: 'open' | 'edit'
}

export interface LogbookEntryParts {
  kit: Kit
  markdown: Markdown
  wire: Wire
  report(error: unknown): void
  projectOf(entry: Entry): string | undefined
  projects(): FolderChoice[]
  projectName(id: string): string | undefined
  pickTag(tag: string): void
}

const tagsOf = (text: string) =>
  text
    .split(',')
    .map(tag => tag.trim())
    .filter(Boolean)

function MarkdownNodes({ markdown, text }: { markdown: Markdown; text: string }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      container.replaceChildren(...markdown.nodes(text))
      return () => container.replaceChildren()
    },
    [markdown, text],
  )
  return <DomBridge mount={mount} style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, overflowWrap: 'anywhere' }} />
}

function InlineLink({ markdown, source }: { markdown: Markdown; source: string }) {
  const mount = useCallback(
    (container: HTMLDivElement) => {
      container.replaceChildren(...markdown.inline(source))
      return () => container.replaceChildren()
    },
    [markdown, source],
  )
  return <DomBridge mount={mount} style={{ display: 'inline-flex', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }} />
}

function EditForm({ parts, entry, onClose }: { parts: LogbookEntryParts; entry: Entry; onClose: () => void }) {
  const { tokens } = useSandTheme()
  const [title, setTitle] = useState(entry.title)
  const [details, setDetails] = useState(entry.details)
  const [tags, setTags] = useState(entry.tags.join(', '))
  const [project, setProject] = useState<string>(entry.project ?? '')
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')

  const known = parts.projects()
  const missing = entry.project && !known.some(item => item.id === entry.project)
  const choices = missing ? [...known, { id: entry.project!, name: parts.projectName(entry.project!) ?? entry.project! }] : known

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setFailure('')
    void parts.wire
      .call(logbookChange, {
        id: entry.id,
        project: project || null,
        title,
        details,
        tags: tagsOf(tags),
      })
      .then(onClose, error => setFailure(errorMessage(error)))
      .finally(() => setSaving(false))
  }

  return (
    <form
      onSubmit={onSubmit}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: 12,
        borderRadius: 8,
        border: `1px solid ${tokens.borderColor}`,
        backgroundColor: tokens.backgroundElevated,
      }}
    >
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: tokens.colorMuted }}>
        Title
        <Input value={title} onChange={event => setTitle(event.target.value)} maxLength={titleLimit} autoFocus />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: tokens.colorMuted }}>
        Details
        <TextArea value={details} onChange={event => setDetails(event.target.value)} rows={6} maxLength={detailsLimit} />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: tokens.colorMuted }}>
        Tags
        <Input value={tags} onChange={event => setTags(event.target.value)} placeholder="Separate tags with commas" />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: tokens.colorMuted }}>
        Project
        <select
          value={project}
          onChange={event => setProject(event.target.value)}
          style={{
            height: 32,
            padding: '0 8px',
            borderRadius: 6,
            border: `1px solid ${tokens.borderColorHover}`,
            backgroundColor: tokens.background,
            color: tokens.color,
            fontSize: 13,
            fontFamily: 'inherit',
          }}
        >
          <option value="">No project</option>
          {choices.map(choice => (
            <option key={choice.id} value={choice.id}>
              {choice.name}
            </option>
          ))}
        </select>
      </label>
      {failure ? <div style={{ fontSize: 12, color: tokens.danger }}>{failure}</div> : null}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" type="submit" disabled={saving || !title.trim()}>
          Save
        </Button>
      </div>
    </form>
  )
}

export function LogbookEntryRow({
  parts,
  entry,
  focus,
  setFocus,
}: {
  parts: LogbookEntryParts
  entry: Entry
  focus: LogbookFocus | undefined
  setFocus: (next: LogbookFocus | undefined) => void
}) {
  const { tokens } = useSandTheme()
  const mode = focus?.id === entry.id ? focus.mode : undefined
  const isOpen = mode !== undefined
  const project = parts.projectOf(entry)

  if (mode === 'edit') {
    return (
      <div style={{ padding: '4px 0' }}>
        <EditForm parts={parts} entry={entry} onClose={() => setFocus({ id: entry.id, mode: 'open' })} />
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 4, padding: 8, borderRadius: 6 }}>
      <div style={{ display: 'flex', minWidth: 0, alignItems: 'flex-start', gap: 8 }}>
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setFocus(isOpen ? undefined : { id: entry.id, mode: 'open' })}
          style={{
            display: 'flex',
            flex: 1,
            minWidth: 0,
            flexDirection: 'column',
            gap: 2,
            border: 'none',
            background: 'transparent',
            padding: 0,
            textAlign: 'left',
            fontFamily: 'inherit',
            cursor: 'pointer',
          }}
        >
          <span
            style={{
              minWidth: 0,
              fontSize: 13,
              fontWeight: 500,
              color: tokens.color,
              overflow: isOpen ? undefined : 'hidden',
              textOverflow: isOpen ? undefined : 'ellipsis',
              whiteSpace: isOpen ? undefined : 'nowrap',
              overflowWrap: isOpen ? 'anywhere' : undefined,
            }}
          >
            {entry.title}
          </span>
          {!isOpen && entry.details ? (
            <span
              style={{
                fontSize: 12,
                color: tokens.colorMuted,
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
              }}
            >
              {entry.details}
            </span>
          ) : null}
        </button>
        {isOpen ? (
          <div style={{ display: 'flex', flexShrink: 0, alignItems: 'center', gap: 4 }}>
            <IconButton
              size="sm"
              label="Edit entry"
              title="Edit entry"
              icon={<Icon node={Pencil} size={14} />}
              onClick={() => setFocus({ id: entry.id, mode: 'edit' })}
            />
            <IconButton
              size="sm"
              label="Remove entry"
              title="Remove entry"
              icon={<Icon node={Trash2} size={14} />}
              onClick={event =>
                parts.kit.confirm(event.nativeEvent)({
                  id: 'remove',
                  label: 'Remove entry',
                  danger: true,
                  confirm: 'Remove this entry from the Logbook? It can’t be brought back.',
                  run: () => parts.wire.call(logbookRemove, { id: entry.id }).catch(parts.report),
                })
              }
            />
          </div>
        ) : null}
      </div>

      {isOpen && entry.details ? <MarkdownNodes markdown={parts.markdown} text={entry.details} /> : null}

      <div style={{ display: 'flex', minWidth: 0, flexWrap: 'wrap', alignItems: 'center', gap: '4px 8px', fontSize: 11, color: tokens.colorMuted }}>
        {entry.author ? <span>{entry.author.name}</span> : null}
        {project ? <span>{project}</span> : null}
        {entry.tags.map(tag => (
          <button
            key={tag}
            type="button"
            title={`Show entries tagged ${tag}`}
            onClick={() => parts.pickTag(tag)}
            style={{
              border: 'none',
              background: 'transparent',
              padding: 0,
              color: tokens.colorSecondary,
              fontSize: 11,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            #{tag}
          </button>
        ))}
        {entry.links.map((link, idx) => (
          <InlineLink key={idx} markdown={parts.markdown} source={linkSource(link)} />
        ))}
      </div>
    </div>
  )
}
