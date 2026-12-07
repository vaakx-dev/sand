import type { RoutineScheduleItem, ScheduleItem, WatchScheduleItem } from '@sand/agent-schedule/contract'
import { errorMessage, oneLine } from '@sand/util'
import { derive, div, dynamicChild, list, show, sig, span } from '@vaakx-dev/vrui'
import type { Parts } from './parts'

function routineError(item: RoutineScheduleItem) {
  return item.next === undefined && item.last?.outcome === 'failed' ? (item.last.error ?? 'Failed') : undefined
}

function scheduleError(item: ScheduleItem) {
  return item.kind === 'routine' ? routineError(item) : item.error
}

function routineWhen(item: RoutineScheduleItem) {
  if (item.when.kind === 'cron') return item.when.cron
  return new Date(item.when.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

function watchDetail(item: WatchScheduleItem) {
  return [item.watchKindLabel, item.target].filter(Boolean).join(' · ')
}

function scheduleMeta(item: ScheduleItem) {
  const failed = scheduleError(item)
  if (failed) return failed
  const lead = item.kind === 'routine' ? routineWhen(item) : watchDetail(item)
  const prefix = item.paused ? `Paused · ${lead}` : lead
  return [prefix, oneLine(item.instructions)].filter(Boolean).join(' · ')
}

function scheduleRow(parts: Parts, item: () => ScheduleItem) {
  const { kit } = parts.ctx
  const menu = kit.contextMenu()
  const actions = () => {
    const current = item()
    const failed = scheduleError(current)
    return [
      failed
        ? {
            id: 'retry',
            label: 'Try again',
            run: () => parts.toasts.attempt('Couldn’t retry schedule', () => parts.store.schedules.retry(current.id)),
          }
        : {
            id: 'pause',
            label: current.paused ? 'Resume' : 'Pause',
            run: () =>
              parts.toasts.attempt(`Couldn’t ${current.paused ? 'resume' : 'pause'} schedule`, () =>
                parts.store.schedules.pause(current.id, !current.paused),
              ),
          },
      {
        id: 'remove',
        label: 'Delete',
        icon: 'trash',
        danger: true,
        confirm: `Delete “${current.name}”?`,
        run: () => parts.toasts.attempt('Couldn’t delete schedule', () => parts.store.schedules.remove(current.id)),
      },
    ]
  }
  const spec = () => ({ title: item().name, actions: actions() })
  const iconKind = derive<'clock' | 'eye'>(() => (item().kind === 'routine' ? 'clock' : 'eye'))
  return div(
    { class: 'contents' },
    kit.listRow({
      surface: 'raised',
      class: 'ui-row',
      ...menu.target(spec, event => menu.openBelow(event, spec)),
      'aria-haspopup': 'menu',
      lead: dynamicChild(iconKind, icon => kit.icon(icon, 'sm')),
      title: span({ class: () => (item().paused ? 'text-neutral-400' : '') }, () => item().name),
      meta: span({ class: () => ['ui-metric', scheduleError(item()) ? kit.toneText.danger : ''] }, () => scheduleMeta(item())),
    }),
    menu.view(),
  )
}

function addRoutineForm(parts: Parts, agentId: string, done: () => void) {
  const { kit } = parts.ctx
  const name = sig('')
  const repeat = sig('')
  const instructions = sig('')
  const saving = sig(false)
  const failure = sig('')
  const ready = () => Boolean(name.get().trim() && repeat.get().trim() && instructions.get().trim()) && !saving.get()

  const submit = async () => {
    if (!ready()) return
    saving.set(true)
    failure.set('')
    try {
      await parts.store.schedules.add({
        kind: 'routine',
        agentId,
        name: name.get().trim(),
        repeat: repeat.get().trim(),
        instructions: instructions.get().trim(),
      })
      done()
    } catch (error) {
      failure.set(errorMessage(error))
    } finally {
      saving.set(false)
    }
  }

  return div(
    { class: 'ui-panel flex flex-col gap-3 p-3' },
    kit.field({ label: 'Name' }, kit.textInput({ bindValue: name, maxLength: 60, placeholder: 'Morning check-in' })),
    kit.field({ label: 'Cron schedule' }, kit.textInput({ bindValue: repeat, placeholder: '0 9 * * 1-5' })),
    kit.field({ label: 'Instructions' }, kit.textArea({ bindValue: instructions, rows: 2, placeholder: 'Summarize what changed overnight.' })),
    show(
      () => Boolean(failure.get()),
      () => kit.errorText(() => failure.get()),
    ),
    div(
      { class: 'flex items-center justify-end gap-2' },
      kit.secondaryAction({ size: 'sm', onClick: done }, 'Cancel'),
      kit.primaryAction({ size: 'sm', disabled: () => !ready(), onClick: () => void submit() }, () => (saving.get() ? 'Adding…' : 'Add routine')),
    ),
  )
}

function schedulesBlock(parts: Parts, agentId: string) {
  const { kit } = parts.ctx
  const items = derive(() => parts.store.schedules.list(agentId) ?? [])
  const adding = sig(false)

  return div(
    { class: 'flex min-w-0 flex-col gap-2' },
    div(
      { class: 'flex min-w-0 items-center justify-between gap-2' },
      span({ class: 'ui-section-head text-neutral-400' }, 'Schedules & watches'),
      kit.secondaryAction({ size: 'sm', onClick: () => adding.update(open => !open) }, () => (adding.get() ? 'Close' : 'Add routine')),
    ),
    show(adding, () => addRoutineForm(parts, agentId, () => adding.set(false))),
    show(
      () => items.get().length > 0,
      () =>
        list(
          items,
          item => item.id,
          item => scheduleRow(parts, () => item.get()),
          div({ class: '-mx-2 flex flex-col gap-1' }),
        ),
    ),
    show(
      () => items.get().length === 0 && !adding.get(),
      () => kit.secondaryText('No routines or watches yet.'),
    ),
  )
}

export { schedulesBlock }
