import type { Answer, Attendee, Calendars, EventPatch, Scope } from '../contract'
import { defaultEnd } from '../edit'
import { guestsOf, instantOf, localZone, locate, pickCalendar, targetOf, whenFrom, type Found } from './find'
import { dayText, lineOf, spanText } from './format'

interface AgendaInput {
  from?: string
  to?: string
  calendar?: string
}

interface CreateInput {
  title: string
  start: string
  end?: string
  zone?: string
  repeat?: string
  calendar?: string
  location?: string
  notes?: string
  attendees?: string[]
  reminders?: number[]
  free?: boolean
}

interface UpdateInput {
  id: string
  calendar?: string
  occurrence?: string
  scope: Scope
  title?: string
  start?: string
  end?: string
  zone?: string
  repeat?: string
  location?: string
  notes?: string
  attendees?: string[]
  reminders?: number[]
  free?: boolean
}

interface DeleteInput {
  id: string
  calendar?: string
  occurrence?: string
  scope: Scope
}

interface RespondInput {
  id: string
  calendar?: string
  response: Answer
}

const WEEK_MS = 7 * 86_400_000

const SCOPE_TEXT: Record<Scope, string> = {
  occurrence: '',
  following: ' from this occurrence on',
  series: ' and all its repeats',
}

const RESPONSE_SAID: Record<Answer, string> = {
  accepted: 'Accepted',
  declined: 'Declined',
  tentative: 'Answered maybe to',
}

function runAgenda(service: Calendars, { from, to, calendar }: AgendaInput) {
  const zone = localZone()
  const start = from ? instantOf(from, zone) : Date.now()
  const end = to ? instantOf(to, zone) : start + WEEK_MS
  const chosen = pickCalendar(service, calendar)
  const all = service.list()
  const names = new Map(all.map(other => [other.id, other.name]))
  const events = service.agenda({ from: start, to: end, zone, ...(chosen && { calendars: [chosen.id] }) })
  const head = `Times in ${zone}. ${dayText(start, zone)} to ${dayText(end - 1, zone)}.`
  if (!events.length) return `${head}\nNo events.`
  const days = Map.groupBy(events, event => dayText(Math.max(event.from, start), zone))
  const lines = [...days].flatMap(([day, list]) => [day, ...list.map(event => lineOf(event, zone, all.length > 1 ? names.get(event.calendar) : undefined))])
  return [head, ...lines].join('\n')
}

function draftOf({ title, start, end, zone = localZone(), repeat, attendees, calendar: _, ...rest }: CreateInput) {
  const begins = whenFrom(start, zone)
  const guests = guestsOf(attendees)
  return {
    ...rest,
    title,
    start: begins,
    end: end ? whenFrom(end, zone) : defaultEnd(begins),
    ...(repeat && { recurrence: { rule: repeat } }),
    ...(guests && { attendees: guests }),
  }
}

async function runCreate(service: Calendars, given: CreateInput) {
  const target = pickCalendar(service, given.calendar)
  const event = await service.create(target?.id, draftOf(given))
  return `Added "${event.title}", ${spanText(event.start, event.end, localZone())} [id ${event.id}]`
}

function guests(found: Found, emails: string[] | undefined): Attendee[] | undefined {
  return emails?.map(email => found.event.attendees?.find(guest => guest.email === email) ?? { email, response: 'needs-action' })
}

function patchOf(found: Found, { title, location, notes, reminders, free, start, end, zone, repeat, attendees }: UpdateInput): EventPatch {
  const own = 'zone' in found.event.start ? found.event.start.zone : undefined
  const at = zone ?? own ?? localZone()
  const invited = guests(found, attendees)
  return {
    ...(title !== undefined && { title }),
    ...(location !== undefined && { location }),
    ...(notes !== undefined && { notes }),
    ...(reminders !== undefined && { reminders }),
    ...(free !== undefined && { free }),
    ...(start && { start: whenFrom(start, at) }),
    ...(end && { end: whenFrom(end, at) }),
    ...(repeat !== undefined && { recurrence: repeat ? { rule: repeat } : null }),
    ...(invited && { attendees: invited }),
  }
}

async function runUpdate(service: Calendars, given: UpdateInput) {
  const found = locate(service, given.id, given.calendar)
  const event = await service.update(targetOf(found, given.occurrence), patchOf(found, given), given.scope)
  return `Changed "${event.title}", ${spanText(event.start, event.end, localZone())} [id ${event.id}]`
}

async function runDelete(service: Calendars, { id, calendar, occurrence, scope }: DeleteInput) {
  const found = locate(service, id, calendar)
  await service.remove(targetOf(found, occurrence), scope)
  return `Deleted "${found.event.title}"${SCOPE_TEXT[scope]}`
}

async function runRespond(service: Calendars, { id, calendar, response }: RespondInput) {
  const found = locate(service, id, calendar)
  const event = await service.respond({ calendar: found.calendar.id, id: found.event.id }, response)
  return `${RESPONSE_SAID[response]} "${event.title}"`
}

export { runAgenda, runCreate, runDelete, runRespond, runUpdate }
