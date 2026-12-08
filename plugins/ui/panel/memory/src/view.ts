import type { Entry } from '@sand/memory/contract'
import type { Toasts } from '@sand/toasts/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { derive, div, dynamicChild, show, sig, span, type Sig } from '@vaakx-dev/vrui'
import { inlineEditor } from './editor'
import { reviewEntriesOf, reviewReason, sectionsOf, topicsOf } from './model'
import type { Memories, MemoryDraft } from './store'

interface ViewParts {
  kit: Kit
  memories: Memories
  toasts: Toasts
  agentId: string
}

type Mode =
  | { kind: 'note' }
  | { kind: 'adding' }
  | { kind: 'editing'; id: string }
  | { kind: 'review' }

const keepEntry = async ({ memories, toasts, agentId }: ViewParts, entry: Entry) => {
  const updated = await toasts.attempt(`Couldn’t keep “${entry.topic}”`, () => memories.keep(agentId, entry.id))
  if (!updated) return undefined
  toasts.show({
    id: `memory:${entry.id}`,
    tone: 'neutral',
    title: `Kept “${entry.topic}”`,
  })
  return updated
}

const dropEntry = async ({ memories, toasts, agentId }: ViewParts, entry: Entry) => {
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

const saveEntry = async ({ memories, toasts, agentId }: ViewParts, draft: MemoryDraft) => {
  const label = draft.id ? `Couldn’t save “${draft.topic}”` : `Couldn’t add “${draft.topic}”`
  return Boolean(await toasts.attempt(label, () => memories.save(agentId, draft)))
}

const reviewRow = (parts: ViewParts, entry: Entry, mode: Sig<Mode>) => {
  const { kit } = parts
  const reason = reviewReason(entry)
  if (!reason) return null

  const run = async (action: 'keep' | 'drop') => {
    const updated = action === 'keep' ? await keepEntry(parts, entry) : await dropEntry(parts, entry)
    if (updated && !reviewEntriesOf(updated.entries, '').length) mode.set({ kind: 'note' })
  }

  return div(
    {
      'data-review-id': entry.id,
      class: 'ui-row flex min-w-0 items-start gap-2 px-2 py-2 transition-colors hover:bg-neutral-800',
    },
    div(
      { class: 'min-w-0 flex-1' },
      div(
        { class: 'mb-1 flex min-w-0 items-center gap-2' },
        kit.badge(reason.tone, reason.label),
        kit.metaLine(entry.topic),
      ),
      div({ class: 'text-sm leading-snug wrap-anywhere text-neutral-100' }, entry.text),
    ),
    div(
      { class: 'flex shrink-0 items-center gap-1 pt-px' },
      kit.secondaryAction(
        { size: 'sm', 'data-action': 'keep', onClick: () => void run('keep') },
        'Keep',
      ),
      kit.quietButton(
        { size: 'sm', 'data-action': 'drop', onClick: () => void run('drop') },
        'Drop',
      ),
    ),
  )
}

const editingEntry = (current: Mode, id: string) => current.kind === 'editing' && current.id === id

const bulletRow = (parts: ViewParts, entry: Entry, mode: Sig<Mode>, topics: string[]) =>
  dynamicChild(
    derive(() => editingEntry(mode.get(), entry.id)),
    editing =>
      editing
        ? inlineEditor({
            kit: parts.kit,
            topics,
            initial: entry,
            onSave: draft => saveEntry(parts, draft),
            onDelete: async () => Boolean(await dropEntry(parts, entry)),
            onCancel: () => mode.set({ kind: 'note' }),
          })
        : parts.kit.rowButton(
            {
              'data-entry-id': entry.id,
              class: 'ui-row items-start gap-2 px-2 py-1.5 text-sm leading-snug text-neutral-200 hover:bg-neutral-800 hover:text-neutral-100',
              onClick: () => mode.set({ kind: 'editing', id: entry.id }),
            },
            span({ class: 'mt-px shrink-0 text-neutral-500' }, '\u2022'),
            span({ class: 'min-w-0 flex-1 wrap-anywhere' }, entry.text),
          ),
  )

const reviewView = (parts: ViewParts, pending: Entry[], mode: Sig<Mode>) =>
  div(
    { 'data-part': 'note-review-view', class: 'flex min-w-0 flex-col gap-2' },
    div(
      { class: 'flex items-center gap-1.5 pb-1' },
      parts.kit.backButton({
        title: 'Back to Note',
        'data-action': 'back-to-note',
        onClick: () => mode.set({ kind: 'note' }),
      }),
      parts.kit.sheetTitle('Review'),
    ),
    pending.length
      ? div({ class: 'flex min-w-0 flex-col gap-2' }, ...pending.map(entry => reviewRow(parts, entry, mode)))
      : parts.kit.emptyState({ text: 'No matching entries.' }),
  )

const noteToolbar = (
  kit: Kit,
  query: Sig<string>,
  mode: Sig<Mode>,
  reviewCount: () => number,
) =>
  div(
    {
      'data-part': 'memory-toolbar',
      class: [
        kit.layer.sticky,
        'sticky top-0 flex shrink-0 items-center gap-1.5 border-b border-neutral-800 bg-neutral-950 px-3 py-2',
      ],
    },
    kit.searchField({
      bindValue: query,
      placeholder: 'Search',
      'aria-label': 'Search memory',
      'data-input': 'search',
    }),
    kit.iconButton(
      {
        title: 'Add memory',
        'aria-label': 'Add memory',
        'data-action': 'open-add',
        onClick: () => mode.set({ kind: 'adding' }),
      },
      kit.icon('plus', 'md'),
    ),
    dynamicChild(reviewCount, count => {
      if (!count) return null
      return kit.chipButton(
        {
          active: () => mode.get().kind === 'review',
          'data-action': 'toggle-note-review',
          class: 'ui-pill ui-metric shrink-0',
          onClick: () => mode.set(mode.get().kind === 'review' ? { kind: 'note' } : { kind: 'review' }),
        },
        `Review (${count})`,
      )
    }),
  )

const memoryPanel = (parts: ViewParts) => {
  const { kit, memories, agentId } = parts
  const query = sig('')
  const mode = sig<Mode>({ kind: 'note' })

  const listed = () => memories.entries(agentId)
  const all = () => listed()?.entries ?? []
  const totalPending = derive(() => reviewEntriesOf(all(), '').length)
  const showingReview = derive(() => mode.get().kind === 'review' && totalPending.get() > 0)
  const bodyState = derive(() => ({
    loaded: listed() !== undefined,
    entries: all(),
    query: query.get(),
    review: showingReview.get(),
  }))

  return div(
    { 'data-part': 'memory-note', class: 'flex min-w-0 flex-col' },
    noteToolbar(kit, query, mode, () => totalPending.get()),
    div(
      { class: 'flex min-w-0 flex-col px-3 py-2' },
      show(
        () => mode.get().kind === 'adding',
        () =>
          inlineEditor({
            kit,
            topics: topicsOf(all()),
            onSave: draft => saveEntry(parts, draft),
            onCancel: () => mode.set({ kind: 'note' }),
          }),
      ),
      dynamicChild(bodyState, ({ loaded, entries, query: search, review }) => {
        if (!loaded) return kit.loadingState()
        if (review) return reviewView(parts, reviewEntriesOf(entries, search), mode)
        const sections = sectionsOf(entries, search)
        if (!sections.length) {
          if (search.trim()) return kit.emptyState({ text: 'No matching entries.' })
          if (!entries.length && mode.get().kind !== 'adding') return kit.emptyState({ text: 'Nothing saved yet.' })
          return null
        }
        const topics = topicsOf(entries)
        return div(
          { class: 'flex min-w-0 flex-col' },
          ...sections.map((section, index) =>
            div(
              { 'data-note-section': section.topic, class: index > 0 ? 'mt-4' : '' },
              div(
                { class: 'mb-2 flex min-w-0 items-center justify-between gap-2 px-2' },
                span({ class: 'ui-section-head truncate text-neutral-400' }, section.topic),
                span({ class: 'ui-section-meta ui-metric shrink-0 text-neutral-500' }, String(section.entries.length)),
              ),
              div(
                { class: 'flex min-w-0 flex-col gap-1' },
                ...section.entries.map(entry => bulletRow(parts, entry, mode, topics)),
              ),
            ),
          ),
        )
      }),
    ),
  )
}

export { memoryPanel }
