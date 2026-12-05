import type { Entry, EntryAction, EntryKind } from '@sand/memory/contract'
import type { Tone } from '@sand/ui-kit/contract'
import { derive, div, dynamicChild, list, p, show, span } from '@vaakx-dev/vrui'
import type { JobsParts } from '../jobs/parts'
import type { Parts } from '../parts'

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

const act = (parts: Parts, bot: string, entry: Entry, action: Quick) =>
  parts.toasts
    .attempt(`Couldn’t ${QUICK[action].label.toLowerCase()} “${entry.topic}”`, () => parts.memory.act(bot, entry.id, action))
    .then(
      done =>
        done &&
        parts.toasts.show({
          id: `memory:${entry.id}`,
          tone: 'neutral',
          title: `${QUICK[action].done} “${entry.topic}”`,
          actions: [{ label: 'Undo', run: () => void parts.toasts.attempt('Couldn’t undo', () => parts.memory.act(bot, entry.id, 'undo')) }],
        }),
    )

const quickButton = (parts: Parts, bot: string, entry: Entry, action: Quick) => {
  const { label, icon } = QUICK[action]
  return parts.ctx.kit.iconButton({ size: 'sm', title: label, 'aria-label': `${label} ${entry.topic}`, onClick: () => void act(parts, bot, entry, action) }, parts.ctx.kit.icon(icon, 'sm'))
}

const entryRow = (parts: Parts, bot: string, entry: Entry) => {
  const { kit } = parts.ctx
  const flag = flagOf(entry)
  return div(
    { class: 'flex min-w-0 items-start gap-3 py-2', 'data-entry': entry.id },
    div(
      { class: 'flex min-w-0 flex-1 flex-col gap-px' },
      p({ class: 'line-clamp-3 text-sm leading-relaxed wrap-anywhere text-neutral-100' }, entry.text),
      div({ class: 'flex min-w-0 items-center gap-2' }, kit.metaLine(`${KINDS[entry.kind]} · ${entry.topic}`), flag ? kit.badge(flag.tone, flag.label) : null),
    ),
    span({ class: '-mr-2 flex shrink-0 items-center' }, ...(flag?.actions ?? KEPT).map(action => quickButton(parts, bot, entry, action))),
  )
}

const entryList = (parts: Parts, bot: string, entries: () => Entry[]) =>
  list(
    derive(entries),
    entry => entry.id,
    entry => dynamicChild(entry, value => entryRow(parts, bot, value)),
    div({ class: 'flex min-w-0 flex-col gap-1' }),
  )

const memoryView = ({ parts, bot }: Pick<JobsParts, 'parts' | 'bot'>) => {
  const { kit } = parts.ctx
  const listed = () => parts.memory.entries(bot)
  const all = () => listed()?.entries ?? []
  const flagged = () => all().filter(entry => flagOf(entry))
  const kept = () => all().filter(entry => !flagOf(entry))
  return kit.pageBody(
    {},
    div(
      { class: 'flex min-w-0 flex-col gap-10' },
      show(
        () => !listed(),
        () => kit.loadingState(),
      ),
      show(
        () => listed() !== undefined && !all().length,
        () => kit.emptyState({ text: 'Nothing saved yet.' }),
      ),
      show(
        () => flagged().length > 0,
        () => kit.pageSection({ title: 'To check' }, entryList(parts, bot, flagged)),
      ),
      show(
        () => kept().length > 0,
        () => kit.pageSection({ title: 'In use' }, entryList(parts, bot, kept)),
      ),
    ),
  )
}

export { memoryView }
