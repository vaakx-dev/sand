import { jobs, jobsChange, type Jobs, type WireJob } from '@sand/jobs/contract'
import { pulse } from '@sand/reactive'
import { copyPathAction } from '@sand/threads-home/contract'
import type { Kit, MenuSpec } from '@sand/ui-kit/contract'
import type { MenuAction, Row, Subject } from '@sand/ui-shell/contract'
import { derive, div, list, span, type Sig } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'

const keyOf = (job: WireJob) => job.id

const rowOf = (job: WireJob): Row => ({ id: job.id, label: job.label, status: 'running', at: job.started })

const newestFirst = (a: WireJob, b: WireJob) => b.started - a.started

const runningOf = (all: WireJob[]) => all.filter(job => job.status === 'running').toSorted(newestFirst)

const stopAction = (stop: () => void): MenuAction => ({
  id: 'stop',
  group: 'run',
  label: 'Stop',
  icon: 'stop',
  danger: true,
  run: stop,
})

const commandLine = (kit: Kit, row: () => Row, menu: () => MenuSpec) => {
  const actions = kit.contextMenu()
  return div(
    { class: 'flex min-w-0 flex-nowrap items-center gap-1' },
    kit.workRow(
      { surface: 'raised', class: 'ui-row min-w-0 flex-1 items-center py-1', ...actions.target(menu, event => actions.openBelow(event, menu)) },
      kit.rowBody(row, { form: 'line' }),
    ),
    actions.button(menu, { size: 'sm' }),
    actions.view(),
  )
}

const commandsOf = (ctx: Context, kit: Kit) => {
  const changes = pulse(ctx, [jobsChange], [jobs])

  const service = (): Jobs | undefined => {
    changes.version.get()
    return ctx.get(jobs)
  }

  const runningIn = (subject: Subject) => runningOf(service()?.list(subject.session) ?? [])

  const menuOf = (job: WireJob): MenuSpec => ({
    title: job.label,
    actions: [
      copyPathAction(kit, job.cwd),
      { id: 'copy-command', group: 'copy', label: 'Copy command', icon: 'term', run: () => kit.copyText(job.command) },
      stopAction(() => void service()?.cancel(job.id)),
    ],
  })

  const render = (subject: () => Subject) => {
    const listed = derive(() => runningIn(subject()))
    return div(
      { class: 'flex min-w-0 flex-col gap-2' },
      div(
        { class: 'flex min-w-0 items-center justify-between gap-2' },
        span({ class: 'ui-section-head text-neutral-400' }, 'Background commands'),
        span({ class: 'ui-section-meta ui-metric text-neutral-500' }, () => String(listed.get().length)),
      ),
      list(listed, keyOf, (job: Sig<WireJob>) => commandLine(kit, () => rowOf(job.get()), () => menuOf(job.get())), div({ class: '-mx-2 flex min-w-0 flex-col gap-1' })),
    )
  }

  return { shows: (subject: Subject) => runningIn(subject).length > 0, render }
}

export { commandsOf }
