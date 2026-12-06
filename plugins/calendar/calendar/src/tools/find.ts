import { isDate, type When } from '@sand/ical'
import { z } from 'zod'
import type { Calendar, CalendarEvent, Calendars, Target } from '../contract'

interface Found {
  calendar: Calendar
  event: CalendarEvent
}

const moment = z.union([z.iso.date(), z.iso.datetime({ local: true })])

const calendarField = z.string().optional().describe('Calendar name or id (default: the main calendar)')

const eventFields = {
  location: z.string().optional(),
  notes: z.string().optional(),
  attendees: z.array(z.email()).optional().describe("Guests' email addresses"),
  reminders: z.array(z.number().int().min(0)).optional().describe('Remind this many minutes before'),
  free: z.boolean().optional().describe('Show the time as free instead of busy'),
}

function localZone() {
  return Temporal.Now.timeZoneId()
}

function whenFrom(text: string, zone: string): When {
  return text.includes('T') ? { time: text, zone } : { date: text }
}

function instantOf(text: string, zone: string) {
  return (text.includes('T') ? Temporal.PlainDateTime.from(text) : Temporal.PlainDate.from(text).toPlainDateTime()).toZonedDateTime(zone).epochMilliseconds
}

function named(calendar: Calendar, name: string) {
  return calendar.id === name || calendar.name.toLowerCase() === name.trim().toLowerCase()
}

function pickCalendar(service: Calendars, name: string | undefined): Calendar | undefined {
  if (!name) return
  const found = service.list().find(calendar => named(calendar, name))
  if (found) return found
  throw new Error(`No calendar called ${name}. Calendars: ${service.list().map(calendar => calendar.name).join(', ')}`)
}

function matches(service: Calendars, id: string, calendar?: string): Found[] {
  return service
    .list()
    .filter(other => !calendar || named(other, calendar))
    .flatMap(other => {
      const event = service.get(other.id, id)
      return event ? [{ calendar: other, event }] : []
    })
}

function locate(service: Calendars, id: string, calendar?: string): Found {
  const [found, other] = matches(service, id, calendar)
  if (!found) throw new Error(`No event with id ${id}. Look it up with calendar agenda first.`)
  if (other) throw new Error(`Event ${id} is in more than one calendar; say which`)
  return found
}

function targetOf({ calendar, event }: Found, occurrence: string | undefined): Target {
  return {
    calendar: calendar.id,
    id: event.id,
    ...(occurrence && { original: isDate(event.start) ? { date: occurrence.slice(0, 10) } : { time: occurrence, zone: event.start.zone } }),
  }
}

function guestsOf(emails: string[] | undefined) {
  return emails?.map(email => ({ email }))
}

export { calendarField, eventFields, guestsOf, instantOf, localZone, locate, moment, pickCalendar, targetOf, whenFrom }
export type { Found }
