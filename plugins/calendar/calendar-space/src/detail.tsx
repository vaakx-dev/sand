import { Control, Surface } from './integrations/root'
import { sig } from '@sand/reactive'
import type { ReactNode } from 'react'
import { type Answer, type Attendee, type Calendar, type Occurrence, type Person, type Response, type Scope } from '@sand/calendar/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { SheetSpec } from '@sand/ui-shell/contract'

import { spanLabel } from './days'

export interface DetailParts {
  event: Occurrence
  calendar?: Calendar
  showCalendar: boolean
  edit(): void
  remove(scope: Scope): Promise<unknown>
  respond(response: Answer): Promise<unknown>
}

const repeats: Record<string, string> = { DAILY: 'Repeats daily', WEEKLY: 'Repeats weekly', MONTHLY: 'Repeats monthly', YEARLY: 'Repeats yearly' }

const repeatText = (rule: string) => repeats[/FREQ=(\w+)/.exec(rule)?.[1] ?? ''] ?? 'Repeats'

const said: Record<Response, string> = { 'needs-action': 'not answered', accepted: 'going', declined: 'not going', tentative: 'maybe' }

const answerLabels: Record<Answer, string> = { accepted: 'Going', tentative: 'Maybe', declined: 'Not going' }

const order: Answer[] = ['accepted', 'tentative', 'declined']

const line = (kit: Kit, glyph: string, text: ReactNode) => (
  <div className="flex items-start gap-3">
    <span className="flex h-5 shrink-0 items-center text-neutral-500">
      <Control build={() => kit.icon(glyph, 'sm')} />
    </span>
    <div className="flex min-w-0 flex-1 flex-col">{text}</div>
  </div>
)
const quiet = (text: string) => <span className="text-neutral-400">{text}</span>
const person = (who: Person, note: string) => (
  <div key={who.email} className="truncate">
    {who.name ?? who.email}
    {quiet(' · ' + note)}
  </div>
)
const people = ({ organizer, attendees = [] }: Occurrence) => [
  ...(organizer ? [person(organizer, 'organizer')] : []),
  ...attendees.filter(guest => guest.email !== organizer?.email).map((guest: Attendee) => person(guest, said[guest.response])),
]

const answering = (kit: Kit, { event, respond }: DetailParts) => {
  const chosen = sig(event.response === 'needs-action' ? undefined : event.response)
  const choose = (response: Answer) => {
    chosen.set(response)
    void respond(response)
  }

  return (
    <div className="flex flex-col gap-2 pt-2">
      <p className="text-sm text-neutral-400">Going?</p>
      <Control
        build={() =>
          kit.segmented(
            order.map(value => ({ value, label: answerLabels[value] })),
            () => chosen.get(),
            choose,
            { label: 'Your answer', fill: true },
          )
        }
      />
    </div>
  )
}
const scopes: { value: Scope; label: string }[] = [
  { value: 'occurrence', label: 'This event' },
  { value: 'following', label: 'This and following' },
  { value: 'series', label: 'All events' },
]

const removal = (kit: Kit, { event, remove }: DetailParts, close: () => void) => {
  const run = (scope: Scope) => async () => {
    await remove(scope)
    close()
  }
  const repeating = Boolean(event.recurrence || event.series)
  return kit.confirmButton({
    action: {
      id: 'delete',
      label: 'Delete',
      icon: 'trash',
      danger: true,
      confirm: `Delete “${event.title}”?`,
      run: run('occurrence'),
      ...(repeating && { choices: scopes.map(scope => ({ id: scope.value, label: scope.label, run: run(scope.value) })) }),
    },
  })
}

export const detailSheet = (kit: Kit, parts: DetailParts): SheetSpec => {
  const { event, calendar, edit } = parts
  const writable = calendar?.capabilities.includes('write') ?? false
  const invited = event.response !== undefined
  const guests = people(event)
  return {
    label: event.title,
    title: event.title,

    ...(writable && {
      head: () => (
        <Surface>
          <Control build={() => kit.iconButton({ title: 'Edit', 'aria-label': 'Edit', surface: 'raised', onClick: edit }, kit.icon('pencil'))} />
        </Surface>
      ),
    }),
    body: () => (
      <Surface>
        <>
          {line(
            kit,
            'clock',
            <>
              {spanLabel(event)}
              {event.recurrence && quiet(repeatText(event.recurrence.rule))}
            </>,
          )}
          {event.location && line(kit, 'pin', event.location)}
          {!!guests.length && line(kit, 'users', guests)}
          {calendar && parts.showCalendar && line(kit, 'calendar', calendar.name)}
          {event.notes && (
            <div className="whitespace-pre-wrap">
              <p className="text-sm text-neutral-400">{event.notes}</p>
            </div>
          )}
          {invited && writable && answering(kit, parts)}
        </>
      </Surface>
    ),
    ...(writable && {
      foot: (close: () => void) => (
        <Surface>
          <Control build={() => removal(kit, parts, close)} />
        </Surface>
      ),
    }),
  }
}
