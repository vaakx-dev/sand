import type { ProjectJob } from '@sand/projects/contract'
import type { ContextMenu, Kit } from '@sand/ui-kit/contract'
import type { MenuAction } from '@sand/ui-shell/contract'
import { derive, div, dynamicChild, list, show, span } from '@vaakx-dev/vrui'
import { card, cardNote, moreButton } from '../card'
import type { Parts } from '../parts'

interface RoutineLike {
  id: string
  name?: string
  label?: string
  instructions?: string
  paused?: boolean
}

interface WatchLike {
  id: string
  label?: string
  name?: string
  kind?: string
  kindLabel?: string
  target?: string
  instructions?: string
  paused?: boolean
  error?: string
}

const jobStatus = (kit: Kit, job: ProjectJob) => {
  if (job.done) return kit.badge('success', 'Done')
  if (job.paused) return kit.badge('neutral', 'Paused')
  return kit.badge('accent', 'Active')
}

const jobMenu = (parts: Parts, agentId: string, job: ProjectJob): MenuAction[] => [
  { id: 'edit', label: 'Edit', icon: 'pencil', run: () => parts.openJobSheet(agentId, job) },
  {
    id: 'done',
    label: job.done ? 'Reopen' : 'Mark done',
    icon: 'check',
    run: () =>
      void parts.toasts.attempt(`Couldn’t update ${job.title}`, () =>
        parts.store.updateJob(agentId, { id: job.id, done: !job.done }),
      ),
  },
  {
    id: 'pause',
    label: job.paused ? 'Resume' : 'Pause',
    run: () =>
      void parts.toasts.attempt(`Couldn’t update ${job.title}`, () =>
        parts.store.updateJob(agentId, { id: job.id, paused: !job.paused }),
      ),
  },
  {
    id: 'delete',
    label: 'Delete',
    icon: 'trash',
    danger: true,
    confirm: `Delete ${job.title}?`,
    run: () => void parts.toasts.attempt(`Couldn’t delete ${job.title}`, () => parts.store.removeJob(agentId, job.id)),
  },
]

const jobCard = (parts: Parts, menu: ContextMenu, agentId: string, job: ProjectJob) => {
  const { kit } = parts.ctx
  const spec = () => ({ title: job.title, actions: jobMenu(parts, agentId, job) })
  return card(
    { 'data-job': job.id },
    div(
      { class: 'flex min-w-0 items-center gap-3' },
      span(
        { class: 'flex min-w-0 flex-1' },
        job.paused || job.done ? kit.secondaryText(job.title) : kit.rowName(job.title),
      ),
      jobStatus(kit, job),
      span({ class: '-mr-2' }, moreButton(kit, menu, spec)),
    ),
    job.goal ? cardNote(job.goal) : null,
  )
}

const automationActions = (
  kit: Kit,
  menu: ContextMenu,
  title: string,
  paused: boolean,
  onToggle: () => void,
  onDelete: () => void,
) => {
  const spec = () => ({
    title,
    actions: [
      { id: 'pause', label: paused ? 'Resume' : 'Pause', run: onToggle },
      { id: 'delete', label: 'Delete', icon: 'trash', danger: true, confirm: `Delete ${title}?`, run: onDelete },
    ],
  })
  return moreButton(kit, menu, spec)
}

const routineRow = (parts: Parts, menu: ContextMenu, agentId: string, routine: RoutineLike) => {
  const { kit } = parts.ctx
  const title = routine.name ?? routine.label ?? 'Routine'
  const paused = Boolean(routine.paused)
  return kit.listRow({
    title,
    meta: routine.instructions ?? (paused ? 'Paused' : 'Active'),
    lead: kit.icon('clock', 'sm'),
    trail: paused ? kit.badge('neutral', 'Paused') : undefined,
    actions: automationActions(
      kit,
      menu,
      title,
      paused,
      () => void parts.toasts.attempt(`Couldn’t update ${title}`, () => parts.store.toggleRoutine(agentId, routine.id, !paused)),
      () => void parts.toasts.attempt(`Couldn’t delete ${title}`, () => parts.store.removeRoutine(agentId, routine.id)),
    ),
    onClick: () => void parts.toasts.attempt(`Couldn’t update ${title}`, () => parts.store.toggleRoutine(agentId, routine.id, !paused)),
  })
}

const watchRow = (parts: Parts, menu: ContextMenu, agentId: string, watch: WatchLike) => {
  const { kit } = parts.ctx
  const title = watch.label ?? watch.name ?? 'Watch'
  const paused = Boolean(watch.paused)
  const metaParts = [watch.kindLabel ?? watch.kind, watch.target, watch.error].filter(Boolean)
  return kit.listRow({
    title,
    meta: metaParts.join(' · ') || watch.instructions || (paused ? 'Paused' : 'Active'),
    lead: kit.icon('eye', 'sm'),
    trail: watch.error ? kit.badge('danger', 'Error') : paused ? kit.badge('neutral', 'Paused') : undefined,
    actions: automationActions(
      kit,
      menu,
      title,
      paused,
      () => void parts.toasts.attempt(`Couldn’t update ${title}`, () => parts.store.toggleWatch(agentId, watch.id, !paused)),
      () => void parts.toasts.attempt(`Couldn’t delete ${title}`, () => parts.store.removeWatch(agentId, watch.id)),
    ),
    onClick: () => void parts.toasts.attempt(`Couldn’t update ${title}`, () => parts.store.toggleWatch(agentId, watch.id, !paused)),
  })
}

const automationView = (parts: Parts, agentId: string) => {
  const { kit } = parts.ctx
  const menu = kit.contextMenu()
  const jobs = derive(() => parts.store.jobs(agentId) ?? [])
  const routines = derive(() => parts.store.routines(agentId) ?? [])
  const watches = derive(() => parts.store.watches(agentId) ?? [])

  return kit.pageBody(
    {},
    div(
      { class: 'flex min-w-0 flex-col gap-10' },
      kit.pageSection(
        {
          title: 'Jobs',
          action: kit.secondaryAction({ size: 'sm', onClick: () => parts.openJobSheet(agentId) }, kit.icon('plus', 'sm'), 'New job'),
        },
        list(
          jobs,
          job => job.id,
          job => dynamicChild(job, value => jobCard(parts, menu, agentId, value)),
          div({ class: 'flex flex-col gap-3' }),
        ),
        show(
          () => parts.store.jobs(agentId) === undefined,
          () => kit.loadingState(),
        ),
        show(
          () => parts.store.jobs(agentId) !== undefined && !jobs.get().length,
          () => kit.emptyState({ text: 'No jobs yet. Add one, or ask the project lead what to keep track of.' }),
        ),
      ),
      kit.pageSection(
        { title: 'Routines' },
        list(
          routines,
          item => item.id,
          item => dynamicChild(item, value => routineRow(parts, menu, agentId, value)),
          div({ class: '-mx-2 flex flex-col' }),
        ),
        show(
          () => parts.store.routines(agentId) !== undefined && !routines.get().length,
          () => kit.emptyState({ text: 'No scheduled routines yet.' }),
        ),
      ),
      kit.pageSection(
        { title: 'Watches' },
        list(
          watches,
          item => item.id,
          item => dynamicChild(item, value => watchRow(parts, menu, agentId, value)),
          div({ class: '-mx-2 flex flex-col' }),
        ),
        show(
          () => parts.store.watches(agentId) !== undefined && !watches.get().length,
          () => kit.emptyState({ text: 'No watches yet.' }),
        ),
      ),
    ),
    menu.view(),
  )
}

export { automationView }
