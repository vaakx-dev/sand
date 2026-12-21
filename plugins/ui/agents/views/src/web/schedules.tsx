import type { RoutineScheduleItem, ScheduleItem, WatchScheduleItem } from '@sand/agent-schedule/contract'
import { errorMessage, oneLine } from '@sand/util'
import { Watch, When, Rows } from '@sand/web-client/web/contract'
import { derive, sig } from '@sand/reactive'
import { cronText } from './cron'
import type { Parts } from './parts'

function routineError(item: RoutineScheduleItem) {
  return item.next === undefined && item.last?.outcome === 'failed' ? (item.last.error ?? 'Failed') : undefined
}

function scheduleError(item: ScheduleItem) {
  return item.kind === 'routine' ? routineError(item) : item.error
}

function routineWhen(item: RoutineScheduleItem) {
  if (item.when.kind === 'cron') return cronText(item.when.cron)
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

const presets = [
  ['Hourly', '0 * * * *'],
  ['Daily', '0 9 * * *'],
  ['Weekdays', '0 9 * * 1-5'],
  ['Weekly', '0 9 * * 1'],
] as const

const localTime = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

function scheduleForm(parts: Parts, agentId: string, done: () => void, item?: ScheduleItem) {
  const { kit } = parts.ctx
  const name = sig(item?.name ?? '')
  const when = item?.kind === 'routine' ? item.when : undefined
  const once = when?.kind === 'once'
  const timed = item?.kind !== 'watch'
  const schedule = sig(once ? localTime(when.at) : when?.cron ?? '')
  const instructions = sig(item?.instructions ?? '')
  const saving = sig(false)
  const failure = sig('')
  const ready = () => Boolean(name.get().trim() && (!timed || schedule.get().trim()) && instructions.get().trim()) && !saving.get()
  const preview = () => {
    const cron = schedule.get().trim()
    if (!cron) return null
    try {
      return kit.secondaryText(cronText(cron))
    } catch (error) {
      return kit.errorText(errorMessage(error))
    }
  }
  const submit = async () => {
    if (!ready()) return
    saving.set(true)
    failure.set('')
    try {
      const fields = { name: name.get().trim(), instructions: instructions.get().trim() }
      const repeat = schedule.get().trim()
      if (item) {
        await parts.store.schedules.update({
          id: item.id,
          ...fields,
          ...(when?.kind === 'cron' && { repeat }),
          ...(once && repeat !== localTime(when.at) && { at: Date.parse(repeat) }),
        })
      } else await parts.store.schedules.add({ kind: 'routine', agentId, repeat, ...fields })
      done()
    } catch (error) {
      failure.set(errorMessage(error))
    } finally {
      saving.set(false)
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {kit.field({ label: 'Name' }, kit.textInput({ bindValue: name, maxLength: 60, placeholder: 'Morning check-in' }))}
      {timed && (once ? kit.field({ label: 'Run at' }, kit.textInput({ bindValue: schedule, type: 'datetime-local' })) : (
        <div className="flex min-w-0 flex-col gap-1">
          {kit.field({ label: when ? 'Cron schedule · ' + when.zone : 'Cron schedule' }, kit.textInput({ bindValue: schedule, placeholder: '0 9 * * 1-5' }))}
          <div className="flex flex-wrap gap-1">
            {presets.map(([label, value]) => <span key={value}>{kit.quietButton({ size: 'sm', onClick: () => schedule.set(value) }, label)}</span>)}
          </div>
          <Watch source={schedule}>{preview}</Watch>
        </div>
      ))}
      {kit.field({ label: 'Instructions' }, kit.textArea({ bindValue: instructions, rows: 4, placeholder: 'Summarize what changed overnight.' }))}
      <When source={() => Boolean(failure.get())}>{() => kit.errorText(() => failure.get())}</When>
      <div className="flex items-center justify-end gap-2">
        {kit.secondaryAction({ size: 'sm', onClick: done }, 'Cancel')}
        {kit.primaryAction({ size: 'sm', disabled: () => !ready(), onClick: () => void submit() }, () => saving.get() ? 'Saving…' : item ? 'Save' : 'Add routine')}
      </div>
    </div>
  )
}

function scheduleInfo(item: ScheduleItem) {
  const time = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  if (item.kind === 'watch') return (
    <>
      <span>{watchDetail(item)}</span>
      {item.changed && <span>Last change · {time(item.changed)}</span>}
      {item.filter?.include && <code>Include: {item.filter.include}</code>}
      {item.filter?.exclude && <code>Exclude: {item.filter.exclude}</code>}
      {item.pace?.cooldownMinutes && <span>Cooldown: {item.pace.cooldownMinutes} min</span>}
      {item.pace?.wakesPerHour && <span>Up to {item.pace.wakesPerHour} wakes per hour</span>}
      {Object.entries(item.info ?? {}).map(([key, value]) => <span key={key}>{key}: {value}</span>)}
      {item.error && <span className="text-danger-400">{item.error}</span>}
    </>
  )
  return (
    <>
      <span>{routineWhen(item)}</span>
      {item.when.kind === 'cron' && <code className="text-xs text-neutral-400">{item.when.cron} · {item.when.zone}</code>}
      {item.next !== undefined && !item.paused && <span>Next run · {time(item.next)}</span>}
      {item.last && <span>Last run · {time(item.last.at)} · {item.last.outcome}</span>}
      {item.last?.reason && <span>{item.last.reason}</span>}
      {item.last?.error && <span className="text-danger-400">{item.last.error}</span>}
      {item.check && <code>Check: {item.check}</code>}
    </>
  )
}

function showSchedule(parts: Parts, initial: ScheduleItem) {
  const { kit, shell } = parts.ctx
  const { schedules } = parts.store
  const { id, agentId } = initial
  const current = () => schedules.list(agentId)?.find(item => item.id === id)
  const edit = sig<ScheduleItem | undefined>(undefined)
  const running = sig(false)
  const run = async () => {
    if (running.get()) return
    running.set(true)
    try {
      await schedules.run(id)
      parts.toasts.show({ tone: 'success', title: 'Run started' })
    } catch (error) {
      parts.toasts.error('Couldn’t start run', error)
    } finally {
      running.set(false)
    }
  }
  shell.sheet({
    label: initial.name,
    title: () => edit.get() ? 'Edit schedule' : current()?.name ?? initial.name,
    size: 'sm',
    body: close => <Watch source={edit}>{editing => editing ? scheduleForm(parts, agentId, () => edit.set(undefined), editing) : (
      <Watch source={current}>{item => {
        if (!item) return kit.emptyState({ text: 'Schedule not found' })
        const retry = item.kind === 'routine' && routineError(item)
        const toggle = () => parts.toasts.attempt('Couldn’t change schedule', () => retry ? schedules.retry(id) : schedules.pause(id, !item.paused))
        return (
          <div className="flex min-w-0 flex-col gap-4 text-sm whitespace-pre-wrap wrap-anywhere">
            <div className="flex flex-col gap-1 text-neutral-300">
              {item.paused && kit.secondaryText('Paused')}
              {scheduleInfo(item)}
            </div>
            <p>{item.instructions}</p>
            <div className="flex flex-wrap items-center gap-2">
              {kit.primaryAction({ size: 'sm', disabled: running, onClick: run }, 'Run now')}
              {kit.secondaryAction({ size: 'sm', onClick: () => edit.set(item) }, 'Edit')}
              {kit.quietButton({ size: 'sm', onClick: toggle }, kit.icon(retry ? 'refresh' : item.paused ? 'play' : 'pause', 'sm'), retry ? 'Try again' : item.paused ? 'Resume' : 'Pause')}
              {kit.confirmButton({ action: {
                id: 'delete', label: 'Delete', danger: true, confirm: 'Delete “' + item.name + '”?',
                run: async () => { await schedules.remove(id); close() },
              } })}
            </div>
          </div>
        )
      }}</Watch>
    )}</Watch>,
  })
}

function scheduleRow(parts: Parts, item: () => ScheduleItem) {
  const { kit } = parts.ctx
  return kit.listRow({
    lead: kit.icon(item().kind === 'routine' ? 'clock' : 'eye', 'sm'),
    title: () => item().name,
    meta: <Watch source={item}>{current => <span className={scheduleError(current) ? kit.toneText.danger : undefined}>{scheduleMeta(current)}</span>}</Watch>,
    opens: true,
    onClick: () => showSchedule(parts, item()),
  })
}

function schedulesBlock(parts: Parts, agentId: string) {
  const { kit } = parts.ctx
  const items = derive(() => parts.store.schedules.list(agentId) ?? [])
  const adding = sig(false)

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="ui-section-head text-neutral-400">{'Schedules & watches'}</span>
        {kit.secondaryAction({ size: 'sm', onClick: () => adding.update(open => !open) }, () => (adding.get() ? 'Close' : 'Add routine'))}
      </div>
      <When source={adding}>{() => scheduleForm(parts, agentId, () => adding.set(false))}</When>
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
