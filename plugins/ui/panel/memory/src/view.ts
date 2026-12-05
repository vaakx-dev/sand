import type { Entry, EntryAction, EntryKind, EntryPut } from '@sand/memory/contract'
import type { Toasts } from '@sand/toasts/contract'
import type { Kit, Tone } from '@sand/ui-kit/contract'
import { derive, div, dynamicChild, list, p, show, sig, span, type Sig } from '@vaakx-dev/vrui'
import { entryForm } from './form'
import type { Memories } from './store'

interface ViewParts {
  kit: Kit
  memories: Memories
  toasts: Toasts
  project: string
}

type Quick = Exclude<EntryAction, 'undo'>

interface Flag {
  label: string
  tone: Tone
  actions: Quick[]
}

const KINDS: Record<EntryKind, string> = { rule: 'Rule', decision: 'Decision', pointer: 'Pointer', observation: 'Note' }

const QUICK: Record<Quick, { label: string; icon: string; done: string }> = {
  keep: { label: 'Keep', icon: 'check', done: 'Kept' },
  recheck: { label: 'Recheck', icon: 'reload', done: 'Rechecked' },
  drop: { label: 'Drop', icon: 'trash', done: 'Dropped' },
}

const KEPT: Quick[] = ['recheck', 'drop']

const flagOf = ({ conflicts, status }: Entry): Flag | undefined => {
  if (conflicts) return { label: 'Conflicts', tone: 'warning', actions: ['keep', 'drop'] }
  if (status === 'stale') return { label: 'Stale', tone: 'warning', actions: ['recheck', 'drop'] }
  return status === 'candidate' ? { label: 'New', tone: 'accent', actions: ['keep', 'drop'] } : undefined
}

const act = ({ memories, toasts, project }: ViewParts, entry: Entry, action: Quick) =>
  toasts
    .attempt(`Couldn’t ${QUICK[action].label.toLowerCase()} “${entry.topic}”`, () => memories.act(project, entry.id, action))
    .then(
      done =>
        done &&
        toasts.show({
          id: `memory:${entry.id}`,
          tone: 'neutral',
          title: `${QUICK[action].done} “${entry.topic}”`,
          actions: [{ label: 'Undo', run: () => void toasts.attempt('Couldn’t undo', () => memories.act(project, entry.id, 'undo')) }],
        }),
    )

const saveEntry = async ({ memories, toasts, project }: ViewParts, draft: EntryPut) => {
  const label = draft.id ? `Couldn’t save “${draft.topic}”` : `Couldn’t add “${draft.topic}”`
  return Boolean(await toasts.attempt(label, () => memories.put(project, draft)))
}

const quickButton = (parts: ViewParts, entry: Entry, action: Quick) => {
  const { label, icon } = QUICK[action]
  return parts.kit.iconButton(
    { size: 'sm', title: label, 'aria-label': `${label} ${entry.topic}`, onClick: () => void act(parts, entry, action) },
    parts.kit.icon(icon, 'sm'),
  )
}

const editButton = (kit: Kit, entry: Entry, onEdit: () => void) =>
  kit.iconButton({ size: 'sm', title: 'Edit', 'aria-label': `Edit ${entry.topic}`, onClick: onEdit }, kit.icon('pencil', 'sm'))

const entryLine = (parts: ViewParts, entry: Entry, onEdit: () => void) => {
  const { kit } = parts
  const flag = flagOf(entry)
  return div(
    { class: 'flex min-w-0 items-start gap-3 py-2', 'data-entry': entry.id },
    div(
      { class: 'flex min-w-0 flex-1 flex-col gap-px' },
      p({ class: 'line-clamp-3 text-sm leading-relaxed wrap-anywhere text-neutral-100' }, entry.text),
      div({ class: 'flex min-w-0 items-center gap-2' }, kit.metaLine(`${KINDS[entry.kind]} · ${entry.topic}`), flag ? kit.badge(flag.tone, flag.label) : null),
    ),
    span(
      { class: '-mr-2 flex shrink-0 items-center' },
      ...(flag?.actions ?? KEPT).map(action => quickButton(parts, entry, action)),
      editButton(kit, entry, onEdit),
    ),
  )
}

const entryRow = (parts: ViewParts, entry: Entry, editing: Sig<string | null>) =>
  dynamicChild(
    derive(() => editing.get() === entry.id),
    open =>
      open
        ? entryForm({
            kit: parts.kit,
            initial: entry,
            onSave: draft => saveEntry(parts, draft),
            onCancel: () => editing.set(null),
          })
        : entryLine(parts, entry, () => editing.set(entry.id)),
  )

const entryList = (parts: ViewParts, entries: () => Entry[], editing: Sig<string | null>) =>
  list(
    derive(entries),
    entry => entry.id,
    entry => dynamicChild(entry, value => entryRow(parts, value, editing)),
    div({ class: 'flex min-w-0 flex-col gap-1' }),
  )

const memoryContent = (parts: ViewParts) => {
  const { kit, memories, project } = parts
  const editing = sig<string | null>(null)
  const creating = () => editing.get() === 'new'
  const listed = () => memories.entries(project)
  const all = () => listed()?.entries ?? []
  const flagged = () => all().filter(entry => flagOf(entry))
  const kept = () => all().filter(entry => !flagOf(entry))

  return div(
    { class: 'flex min-w-0 flex-col gap-6' },
    div(
      { class: 'flex items-center justify-between gap-2' },
      kit.metaLine('Shared across threads and leads in this project.'),
      show(
        () => !creating(),
        () => kit.secondaryAction({ size: 'sm', onClick: () => editing.set('new') }, kit.icon('plus', 'sm'), 'Add entry'),
      ),
    ),
    show(
      creating,
      () =>
        entryForm({
          kit,
          onSave: draft => saveEntry(parts, draft),
          onCancel: () => editing.set(null),
        }),
    ),
    show(
      () => !listed(),
      () => kit.loadingState(),
    ),
    show(
      () => listed() !== undefined && !all().length && !creating(),
      () => kit.emptyState({ text: 'Nothing saved yet.' }),
    ),
    show(
      () => flagged().length > 0,
      () => kit.pageSection({ title: 'To check' }, entryList(parts, flagged, editing)),
    ),
    show(
      () => kept().length > 0,
      () => kit.pageSection({ title: 'In use' }, entryList(parts, kept, editing)),
    ),
  )
}

const memoryPage = (parts: ViewParts) => parts.kit.pageBody({}, memoryContent(parts))

const memoryPanel = (parts: ViewParts) => div({ class: 'flex min-w-0 flex-col gap-6 p-4' }, memoryContent(parts))

export { memoryPage, memoryPanel }
