import type { Entry } from '@sand/memory/contract'
import { derive, useSignal } from '@sand/reactive'
import type { Toasts } from '@sand/toasts/contract'
import { Button, EmptyState, Icon, IconButton, Input, useSandTheme } from '@sand/ui'
import { ArrowLeft, Plus, Search } from 'lucide'
import { useEffect, useMemo, useRef, useState } from 'react'
import { MemoryInlineEditor } from './editor'
import { reviewEntriesOf, reviewReason, sectionsOf, topicsOf } from './model'
import type { Memories, MemoryDraft } from './store'

export interface MemoryViewParts {
  memories: Memories
  toasts: Toasts
  agentId: string
}

type Mode =
  | { kind: 'note' }
  | { kind: 'adding' }
  | { kind: 'editing'; id: string }
  | { kind: 'review' }

const keepEntry = async ({ memories, toasts, agentId }: MemoryViewParts, entry: Entry) => {
  const updated = await toasts.attempt(`Couldn’t keep “${entry.topic}”`, () => memories.keep(agentId, entry.id))
  if (!updated) return undefined
  toasts.show({ id: `memory:${entry.id}`, tone: 'neutral', title: `Kept “${entry.topic}”` })
  return updated
}

const dropEntry = async ({ memories, toasts, agentId }: MemoryViewParts, entry: Entry) => {
  const updated = await toasts.attempt(`Couldn’t drop “${entry.topic}”`, () => memories.drop(agentId, entry.id))
  if (!updated) return undefined
  toasts.show({
    id: `memory:${entry.id}`,
    tone: 'neutral',
    title: `Dropped “${entry.topic}”`,
    actions: [
      {
        label: 'Undo',
        run: () =>
          void toasts.attempt('Couldn’t undo', () =>
            memories.save(agentId, { kind: entry.kind, topic: entry.topic, text: entry.text }),
          ),
      },
    ],
  })
  return updated
}

const saveEntry = async ({ memories, toasts, agentId }: MemoryViewParts, draft: MemoryDraft) => {
  const label = draft.id ? `Couldn’t save “${draft.topic}”` : `Couldn’t add “${draft.topic}”`
  return Boolean(await toasts.attempt(label, () => memories.save(agentId, draft)))
}

function ReviewBadge({ tone, label }: { tone: string; label: string }) {
  const { tokens } = useSandTheme()
  const colors =
    tone === 'warning'
      ? { bg: tokens.warningBg, border: tokens.warningBorder, fg: tokens.warning }
      : tone === 'danger'
        ? { bg: tokens.dangerBg, border: tokens.dangerBorder, fg: tokens.danger }
        : { bg: tokens.infoBg, border: tokens.infoBorder, fg: tokens.info }
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        height: 20,
        padding: '0 6px',
        borderRadius: 4,
        border: `1px solid ${colors.border}`,
        backgroundColor: colors.bg,
        color: colors.fg,
        fontSize: 11,
        fontWeight: 500,
        flexShrink: 0,
      }}
    >
      {label}
    </span>
  )
}

export function MemoryTabView({ parts }: { parts: MemoryViewParts }) {
  const { tokens } = useSandTheme()
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<Mode>({ kind: 'note' })

  const listedRef = useRef(() => parts.memories.entries(parts.agentId))
  listedRef.current = () => parts.memories.entries(parts.agentId)
  const listedDerived = useMemo(() => derive(() => listedRef.current()), [])
  useEffect(() => () => listedDerived.dispose(), [listedDerived])
  const listed = useSignal(listedDerived)
  const all = listed?.entries ?? []
  const totalPending = reviewEntriesOf(all, '').length
  const showingReview = mode.kind === 'review' && totalPending > 0
  const sections = sectionsOf(all, query)
  const topics = topicsOf(all)

  const handleReviewAction = async (entry: Entry, action: 'keep' | 'drop') => {
    const updated = action === 'keep' ? await keepEntry(parts, entry) : await dropEntry(parts, entry)
    if (updated && !reviewEntriesOf(updated.entries, '').length) setMode({ kind: 'note' })
  }

  return (
    <div data-part="memory-note" style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>
      <div
        data-part="memory-toolbar"
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 10,
          display: 'flex',
          flexShrink: 0,
          alignItems: 'center',
          gap: 6,
          borderBottom: `1px solid ${tokens.borderColor}`,
          backgroundColor: tokens.background,
          padding: '8px 12px',
        }}
      >
        <Input
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="Search"
          aria-label="Search memory"
          data-input="search"
          leading={<Icon node={Search} size={14} />}
          containerStyle={{ flex: 1 }}
        />
        <IconButton
          size="md"
          label="Add memory"
          title="Add memory"
          data-action="open-add"
          icon={<Icon node={Plus} size={16} />}
          onClick={() => setMode({ kind: 'adding' })}
        />
        {totalPending > 0 ? (
          <Button
            size="sm"
            variant={mode.kind === 'review' ? 'primary' : 'default'}
            data-action="toggle-note-review"
            onClick={() => setMode(mode.kind === 'review' ? { kind: 'note' } : { kind: 'review' })}
            style={{ borderRadius: 9999, flexShrink: 0 }}
          >
            Review ({totalPending})
          </Button>
        ) : null}
      </div>

      <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', padding: '8px 12px' }}>
        {mode.kind === 'adding' ? (
          <MemoryInlineEditor
            topics={topics}
            onSave={draft => saveEntry(parts, draft)}
            onCancel={() => setMode({ kind: 'note' })}
          />
        ) : null}

        {listed === undefined ? (
          <div style={{ padding: 16, fontSize: 12, color: tokens.colorMuted }}>Loading…</div>
        ) : showingReview ? (
          <div data-part="note-review-view" style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, paddingBottom: 4 }}>
              <IconButton
                size="sm"
                label="Back to Note"
                title="Back to Note"
                data-action="back-to-note"
                icon={<Icon node={ArrowLeft} size={14} />}
                onClick={() => setMode({ kind: 'note' })}
              />
              <span style={{ fontSize: 13, fontWeight: 600, color: tokens.color }}>Review</span>
            </div>
            {reviewEntriesOf(all, query).length > 0 ? (
              reviewEntriesOf(all, query).map(entry => {
                const reason = reviewReason(entry)
                if (!reason) return null
                return (
                  <div
                    key={entry.id}
                    data-review-id={entry.id}
                    style={{
                      display: 'flex',
                      minWidth: 0,
                      alignItems: 'flex-start',
                      gap: 8,
                      padding: 8,
                      borderRadius: 6,
                      backgroundColor: tokens.backgroundElevated,
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                        <ReviewBadge tone={reason.tone} label={reason.label} />
                        <span style={{ fontSize: 12, color: tokens.colorMuted }}>{entry.topic}</span>
                      </div>
                      <div style={{ fontSize: 13, lineHeight: '18px', color: tokens.color, overflowWrap: 'anywhere' }}>{entry.text}</div>
                    </div>
                    <div style={{ display: 'flex', flexShrink: 0, alignItems: 'center', gap: 4 }}>
                      <Button size="sm" variant="default" data-action="keep" onClick={() => void handleReviewAction(entry, 'keep')}>
                        Keep
                      </Button>
                      <Button size="sm" variant="ghost" data-action="drop" onClick={() => void handleReviewAction(entry, 'drop')}>
                        Drop
                      </Button>
                    </div>
                  </div>
                )
              })
            ) : (
              <EmptyState title="No matching entries." />
            )}
          </div>
        ) : !sections.length ? (
          query.trim() ? (
            <EmptyState title="No matching entries." />
          ) : !all.length && mode.kind !== 'adding' ? (
            <EmptyState title="Nothing saved yet." />
          ) : null
        ) : (
          <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column' }}>
            {sections.map((section, index) => (
              <div key={section.topic} data-note-section={section.topic} style={{ marginTop: index > 0 ? 16 : 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '0 8px 8px' }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: tokens.colorMuted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {section.topic}
                  </span>
                  <span style={{ fontSize: 11, color: tokens.colorSubtle, fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                    {section.entries.length}
                  </span>
                </div>
                <div style={{ display: 'flex', minWidth: 0, flexDirection: 'column', gap: 4 }}>
                  {section.entries.map(entry =>
                    mode.kind === 'editing' && mode.id === entry.id ? (
                      <MemoryInlineEditor
                        key={entry.id}
                        topics={topics}
                        initial={entry}
                        onSave={draft => saveEntry(parts, draft)}
                        onDelete={async () => Boolean(await dropEntry(parts, entry))}
                        onCancel={() => setMode({ kind: 'note' })}
                      />
                    ) : (
                      <button
                        key={entry.id}
                        type="button"
                        data-entry-id={entry.id}
                        onClick={() => setMode({ kind: 'editing', id: entry.id })}
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 8,
                          width: '100%',
                          padding: '6px 8px',
                          borderRadius: 6,
                          border: 'none',
                          background: 'transparent',
                          color: tokens.colorSecondary,
                          fontSize: 13,
                          lineHeight: '18px',
                          textAlign: 'left',
                          fontFamily: 'inherit',
                          cursor: 'pointer',
                        }}
                      >
                        <span style={{ flexShrink: 0, color: tokens.colorMuted }}>•</span>
                        <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{entry.text}</span>
                      </button>
                    ),
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
