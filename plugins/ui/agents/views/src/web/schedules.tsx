import type { RoutineScheduleItem, ScheduleItem, WatchScheduleItem } from '@sand/agent-schedule/contract'
import { errorMessage, oneLine } from '@sand/util'
import { menuTarget, slot, Watch, When, Rows } from '@sand/web-client/web/contract'
import { derive, sig } from '@sand/reactive'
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
            run: () => parts.toasts.attempt(`Couldn’t ${current.paused ? 'resume' : 'pause'} schedule`, () => parts.store.schedules.pause(current.id, !current.paused)),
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
  const target = menuTarget(menu.target(spec, event => menu.openBelow(event, spec)))
  return (
    <div className="contents">
      <button
        ref={target}
        type="button"
        aria-haspopup="menu"
        className="ui-row group flex min-h-8 w-full min-w-0 items-center gap-3 px-2 py-1 text-left text-sm text-neutral-100 ring-inset transition-colors hover:bg-neutral-700 touch:min-h-12"
      >
        <span className="inline-flex shrink-0 text-neutral-400">
          <Watch source={() => item().kind}>{kind => kit.icon(kind === 'routine' ? 'clock' : 'eye', 'sm')}</Watch>
        </span>
        <Watch source={item}>
          {current => (
            <span className="flex min-w-0 flex-1 flex-col">
              <span className={`min-w-0 truncate text-sm font-medium ${current.paused ? 'text-neutral-400' : 'text-neutral-200'}`}>{current.name}</span>
              <span className={`ui-metric truncate text-xs ${scheduleError(current) ? kit.toneText.danger : 'text-neutral-500'}`}>{scheduleMeta(current)}</span>
            </span>
          )}
        </Watch>
      </button>
      {slot(menu.view())}
    </div>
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

  return (
    <div className="ui-panel flex flex-col gap-3 p-3">
      {slot(kit.field({ label: 'Name' }, kit.textInput({ bindValue: name, maxLength: 60, placeholder: 'Morning check-in' })))}
      {slot(kit.field({ label: 'Cron schedule' }, kit.textInput({ bindValue: repeat, placeholder: '0 9 * * 1-5' })))}
      {slot(kit.field({ label: 'Instructions' }, kit.textArea({ bindValue: instructions, rows: 2, placeholder: 'Summarize what changed overnight.' })))}
      <When source={() => Boolean(failure.get())}>{() => kit.errorText(() => failure.get())}</When>
      <div className="flex items-center justify-end gap-2">
        {slot(kit.secondaryAction({ size: 'sm', onClick: done }, 'Cancel'))}
        {slot(kit.primaryAction({ size: 'sm', disabled: () => !ready(), onClick: () => void submit() }, () => (saving.get() ? 'Adding…' : 'Add routine')))}
      </div>
    </div>
  )
}

function schedulesBlock(parts: Parts, agentId: string) {
  const { kit } = parts.ctx
  const items = derive(() => parts.store.schedules.list(agentId) ?? [])
  const adding = sig(false)

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="ui-section-head text-neutral-400">{'Schedules & watches'}</span>
        {slot(kit.secondaryAction({ size: 'sm', onClick: () => adding.update(open => !open) }, () => (adding.get() ? 'Close' : 'Add routine')))}
      </div>
      <When source={adding}>{() => addRoutineForm(parts, agentId, () => adding.set(false))}</When>
      <When source={() => items.get().length > 0}>
        {() => (
          <div className="-mx-2 flex flex-col gap-1">
            <Rows items={items} identify={item => item.id}>
              {item => scheduleRow(parts, () => item.get())}
            </Rows>
          </div>
        )}
      </When>
      <When source={() => items.get().length === 0 && !adding.get()}>{() => kit.secondaryText('No routines or watches yet.')}</When>
    </div>
  )
}

export { schedulesBlock }
