import { Control, Surface } from './integrations/root'
import { sig, useSignal, type Sig } from '@sand/reactive'
import type { ReactNode } from 'react'
import { Row } from '@sand/ui'
import type { Calendar, EventDraft, EventPatch, Occurrence, Scope, When } from '@sand/calendar/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { SheetSpec } from '@sand/ui-shell/contract'
import { errorMessage } from '@sand/util'

import { addDays, browserZone, dateInput, fromInputs, isAllDay, timeInput } from './days'

export interface Edit {
  event: Occurrence
  update(patch: EventPatch, scope: Scope): Promise<unknown>
}

export interface FormParts {
  edit?: Edit
  at?: number
  calendars: Calendar[]
  create(event: EventDraft, calendar?: string): Promise<unknown>
}

const repeatChoices = [
  { value: '', label: 'Never' },
  { value: 'FREQ=DAILY', label: 'Daily' },
  { value: 'FREQ=WEEKLY', label: 'Weekly' },
  { value: 'FREQ=MONTHLY', label: 'Monthly' },
  { value: 'FREQ=YEARLY', label: 'Yearly' },
]

const scopeChoices: { value: Scope; label: string }[] = [
  { value: 'occurrence', label: 'This event' },
  { value: 'following', label: 'This and following' },
  { value: 'series', label: 'All events' },
]

const hour = 3_600_000

interface Fields {
  title: Sig<string>
  allDay: Sig<boolean>
  startDate: Sig<string>
  startTime: Sig<string>
  endDate: Sig<string>
  endTime: Sig<string>
  repeat: Sig<string>
  location: Sig<string>
  notes: Sig<string>
}

const fieldsOf = ({ edit, at }: FormParts): Fields => {
  const event = edit?.event
  const from = event?.from ?? at ?? Math.ceil(Date.now() / hour) * hour
  const to = event?.to ?? from + hour
  const allDay = event ? isAllDay(event.start) : false
  return {
    title: sig(event?.title ?? ''),
    allDay: sig(allDay),
    startDate: sig(dateInput(from)),
    startTime: sig(timeInput(from)),
    endDate: sig(dateInput(allDay ? addDays(to, -1) : to)),
    endTime: sig(timeInput(to)),
    repeat: sig(event?.recurrence?.rule ?? ''),
    location: sig(event?.location ?? ''),
    notes: sig(event?.notes ?? ''),
  }
}

const whenOf = (fields: Fields, date: Sig<string>, time: Sig<string>, end: boolean): When => {
  if (!fields.allDay.get()) return { time: `${date.get()}T${time.get()}`, zone: browserZone() }
  return { date: end ? dateInput(addDays(fromInputs(date.get(), ''), 1)) : date.get() }
}

const timesOf = (fields: Fields) => ({
  start: whenOf(fields, fields.startDate, fields.startTime, false),
  end: whenOf(fields, fields.endDate, fields.endTime, true),
})

const draftOf = (fields: Fields): EventDraft => ({
  title: fields.title.get().trim(),
  ...timesOf(fields),
  ...(fields.repeat.get() && { recurrence: { rule: fields.repeat.get() } }),
  ...(fields.location.get().trim() && { location: fields.location.get().trim() }),
  ...(fields.notes.get().trim() && { notes: fields.notes.get().trim() }),
})

const patchOf = (fields: Fields, before: Fields): EventPatch => {
  const changed = (key: keyof Fields) => fields[key].get() !== before[key].get()
  const timing = (['allDay', 'startDate', 'startTime', 'endDate', 'endTime'] as const).some(changed)
  return {
    ...(changed('title') && { title: fields.title.get().trim() }),
    ...(timing && timesOf(fields)),
    ...(changed('repeat') && { recurrence: fields.repeat.get() ? { rule: fields.repeat.get() } : null }),
    ...(changed('location') && { location: fields.location.get().trim() }),
    ...(changed('notes') && { notes: fields.notes.get().trim() }),
  }
}

const field = (label: string, control: ReactNode) => (
  <div className="flex min-w-0 flex-col gap-1">
    <span className="text-xs text-neutral-500">{label}</span>
    {control}
  </div>
)
const base = 'ui-input min-w-0 px-3 text-neutral-100 outline-none placeholder:text-neutral-500'
const small = 'h-8 text-sm touch:min-h-8 touch:text-base'
function Input({
  value,
  label,
  type = 'text',
  size = 'w-full',
  changed,
  submit,
}: {
  value: Sig<string>
  label: string
  type?: string
  size?: string
  changed?: () => void
  submit?: () => void
}) {
  return (
    <input
      autoComplete="off"
      spellCheck={false}
      type={type}
      aria-label={label}
      className={[base, size, submit ? 'h-10 text-base' : small].join(' ')}
      placeholder={label}
      autoFocus={!!submit}
      value={useSignal(value)}
      onChange={event => {
        value.set(event.target.value)
        changed?.()
      }}
      onKeyDown={event => {
        if (event.key === 'Enter') submit?.()
      }}
    />
  )
}
function Moment({ fields, date, time, changed }: { fields: Fields; date: Sig<string>; time: Sig<string>; changed?: () => void }) {
  return (
    <Row wrap>
      <Input type="date" value={date} size="w-40" label="Date" changed={changed} />
      {!useSignal(fields.allDay) && <Input type="time" value={time} size="w-32" label="Time" changed={changed} />}
    </Row>
  )
}
function Notes({ value }: { value: Sig<string> }) {
  return (
    <textarea
      autoComplete="off"
      value={useSignal(value)}
      rows={3}
      placeholder="Notes"
      aria-label="Notes"
      onChange={event => value.set(event.target.value)}
      className={base + ' block w-full resize-none py-2 text-base leading-relaxed md:text-sm touch:text-base'}
    />
  )
}
function Failure({ failure, kit }: { failure: Sig<string | undefined>; kit: Kit }) {
  const text = useSignal(failure)
  return text ? <Control build={() => kit.errorText(text)} /> : null
}
const keepDuration = (fields: Fields) => {
  const startOf = () => fromInputs(fields.startDate.get(), fields.startTime.get())
  let start = startOf()
  return () => {
    const moved = startOf()
    const end = fromInputs(fields.endDate.get(), fields.endTime.get())
    if (Number.isNaN(moved) || Number.isNaN(end)) return
    const shifted = end + moved - start
    start = moved
    fields.endDate.set(dateInput(shifted))
    fields.endTime.set(timeInput(shifted))
  }
}

export const formSheet = (kit: Kit, parts: FormParts): SheetSpec => {
  const { edit } = parts
  const event = edit?.event
  const fields = fieldsOf(parts)
  const before = fieldsOf(parts)
  const calendar = sig(parts.calendars[0]?.id)
  const scope = sig<Scope>('occurrence')
  const saving = sig(false)
  const failure = sig<string | undefined>(undefined)
  const repeating = Boolean(event?.recurrence || event?.series)
  const custom = !repeatChoices.some(choice => choice.value === fields.repeat.get())
  const choices = custom ? [...repeatChoices, { value: fields.repeat.get(), label: 'Custom' }] : repeatChoices
  const valid = () => Boolean(fields.title.get().trim())
  const save = (close: () => void) => {
    if (!valid() || saving.get()) return
    saving.set(true)
    const done = edit ? edit.update(patchOf(fields, before), scope.get()) : parts.create(draftOf(fields), calendar.get())
    done.then(close, (error: unknown) => {
      saving.set(false)
      failure.set(errorMessage(error))
    })
  }
  return {
    label: event ? 'Edit event' : 'New event',
    title: event ? 'Edit event' : 'New event',

    body: close => (
      <Surface>
        <>
          <Input value={fields.title} label="Title" submit={() => save(close)} />
          <Control
            build={() =>
              kit.settingsRow(
                { title: 'All day' },
                kit.toggleSwitch({ on: () => fields.allDay.get(), 'aria-label': 'All day', onClick: () => fields.allDay.update(on => !on) }),
              )
            }
          />
          {field('Starts', <Moment fields={fields} date={fields.startDate} time={fields.startTime} changed={keepDuration(fields)} />)}
          {field('Ends', <Moment fields={fields} date={fields.endDate} time={fields.endTime} />)}
          {field(
            'Repeats',
            <Control
              build={() =>
                kit.segmented(
                  choices,
                  () => fields.repeat.get(),
                  value => fields.repeat.set(value),
                  { label: 'Repeats' },
                )
              }
            />,
          )}
          <Input value={fields.location} label="Location" />
          <Notes value={fields.notes} />
          {!event &&
            parts.calendars.length > 1 &&
            field(
              'Calendar',
              <Control
                build={() =>
                  kit.segmented(
                    parts.calendars.map(one => ({ value: one.id, label: one.name })),
                    () => calendar.get(),
                    value => calendar.set(value),
                    { label: 'Calendar' },
                  )
                }
              />,
            )}
          {repeating &&
            field(
              'Change',
              <Control
                build={() =>
                  kit.segmented(
                    scopeChoices,
                    () => scope.get(),
                    value => scope.set(value),
                    { label: 'Change' },
                  )
                }
              />,
            )}
          <Failure failure={failure} kit={kit} />
        </>
      </Surface>
    ),
    foot: close => (
      <Surface>
        <>
          <Control build={() => kit.quietButton({ onClick: close }, 'Cancel')} />
          <Control build={() => kit.primaryAction({ disabled: () => !valid() || saving.get(), onClick: () => save(close) }, 'Save')} />
        </>
      </Surface>
    ),
  }
}
