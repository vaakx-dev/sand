import type { Entry, EntryAction, EntryPut } from '@sand/memory/contract'
import type { Toasts } from '@sand/toasts/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { derive, div, dynamicChild, show, sig, span, type Sig } from '@vaakx-dev/vrui'
import { inlineEditor } from './editor'
import { reviewEntriesOf, reviewReason, sectionsOf, topicsOf } from './model'
import type { Memories } from './store'

interface ViewParts {
  kit: Kit
  memories: Memories
  toasts: Toasts
  project: string
}

type Mode =
  | { kind: 'note' }
  | { kind: 'adding' }
  | { kind: 'editing'; id: string }
  | { kind: 'review' }

type ReviewOutcome = Exclude<EntryAction, 'undo'>

const OUTCOME_TEXT: Record<ReviewOutcome, { verb: string; done: string }> = {
  keep: { verb: 'keep', done: 'Kept' },
  recheck: { verb: 'keep', done: 'Kept' },
  drop: { verb: 'drop', done: 'Dropped' },
}

const actOnEntry = async ({ memories, toasts, project }: ViewParts, entry: Entry, action: ReviewOutcome) => {
  const { verb, done } = OUTCOME_TEXT[action]
  const updated = await toasts.attempt(`Couldn’t ${verb} “${entry.topic}”`, () => memories.act(project, entry.id, action))
  if (!updated) return undefined
  toasts.show({
    id: `memory:${entry.id}`,
    tone: 'neutral',
    title: `${done} “${entry.topic}”`,
    actions: [{ label: 'Undo', run: () => void toasts.attempt('Couldn’t undo', () => memories.act(project, entry.id, 'undo')) }],
  })
  return updated
}

const saveEntry = async ({ memories, toasts, project }: ViewParts, draft: EntryPut) => {
  const label = draft.id ? `Couldn’t save “${draft.topic}”` : `Couldn’t add “${draft.topic}”`
  return Boolean(await toasts.attempt(label, () => memories.put(project, draft)))
}

const reviewRow = (parts: ViewParts, entry: Entry, mode: Sig<Mode>) => {
  const { kit } = parts
  const reason = reviewReason(entry)
  if (!reason) return null

  const run = async (action: ReviewOutcome) => {
    const updated = await actOnEntry(parts, entry, action)
    if (updated && !reviewEntriesOf(updated.entries, '').length) mode.set({ kind: 'note' })
  }

  return div(
    {
      'data-review-id': entry.id,
      class: 'flex min-w-0 items-start gap-2 rounded-lg bg-neutral-900/70 px-3 py-2',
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
        { size: 'sm', 'data-action': 'keep', onClick: () => void run(reason.keepAction) },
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
            onDelete: async () => Boolean(await actOnEntry(parts, entry, 'drop')),
            onCancel: () => mode.set({ kind: 'note' }),
          })
        : parts.kit.rowButton(
            {
              'data-entry-id': entry.id,
              class: 'items-start gap-2 rounded-md px-1.5 py-1 text-sm leading-snug text-neutral-200 hover:bg-neutral-900 hover:text-neutral-100',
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
  surface: 'panel' | 'page',
) =>
  div(
    {
      'data-part': 'memory-toolbar',
      class: [
        'flex shrink-0 items-center gap-1.5',
        surface === 'panel' ? [kit.layer.sticky, 'sticky top-0 border-b border-neutral-800 bg-neutral-950 px-3 py-2'] : 'pb-1',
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
          class: 'shrink-0 border border-neutral-800',
          onClick: () => mode.set(mode.get().kind === 'review' ? { kind: 'note' } : { kind: 'review' }),
        },
        `Review (${count})`,
      )
    }),
  )

const memoryNote = (parts: ViewParts, surface: 'panel' | 'page') => {
  const { kit, memories, project } = parts
  const query = sig('')
  const mode = sig<Mode>({ kind: 'note' })

  const listed = () => memories.entries(project)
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
    noteToolbar(kit, query, mode, () => totalPending.get(), surface),
    div(
      { class: ['flex min-w-0 flex-col', surface === 'panel' ? 'px-3 py-2' : 'pt-3'] },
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
              { 'data-note-section': section.topic, class: index > 0 ? 'mt-3' : '' },
              div({ class: 'mb-1 text-xs font-semibold tracking-wide text-neutral-400' }, section.topic),
              div(
                { class: 'flex min-w-0 flex-col' },
                ...section.entries.map(entry => bulletRow(parts, entry, mode, topics)),
              ),
            ),
          ),
        )
      }),
    ),
  )
}

const memoryPage = (parts: ViewParts) => parts.kit.pageBody({}, memoryNote(parts, 'page'))

const memoryPanel = (parts: ViewParts) => memoryNote(parts, 'panel')

export { memoryPage, memoryPanel }
