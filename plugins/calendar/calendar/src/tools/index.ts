import type { Effect, Tool, ToolGroup } from '@sand/tools/contract'
import { z } from 'zod'
import { answers, scopes, timeZone, type Calendars } from '../contract'
import { runAgenda, runCreate, runDelete, runRespond, runUpdate } from './actions'
import { calendarField, eventFields, moment } from './find'
import { clock, runFreeTime } from './free'

const ACTIONS = ['agenda', 'free_time', 'create', 'update', 'delete', 'respond'] as const

type Action = (typeof ACTIONS)[number]

const EFFECTS: Record<Action, Effect> = {
  agenda: 'read',
  free_time: 'read',
  create: 'write',
  update: 'write',
  delete: 'delete',
  respond: 'send',
}

const input = z.object({
  action: z.enum(ACTIONS).describe('agenda, free_time, create, update, delete or respond'),
  from: moment.optional().describe('First day or time for agenda or free_time'),
  to: moment.optional().describe('End day or time for agenda or free_time'),
  minutes: z.number().int().min(5).max(1440).optional().describe('Minimum free slot length in minutes for free_time'),
  day_start: clock.optional().describe('Earliest time of day for free_time (default 09:00)'),
  day_end: clock.optional().describe('Latest time of day for free_time (default 18:00)'),
  people: z.array(z.email()).optional().describe("Other people's emails whose busy times free_time respects"),
  id: z.string().optional().describe('Event id from agenda, for update, delete or respond'),
  calendar: calendarField,
  occurrence: moment.optional().describe('Occurrence start from agenda for a repeating event, for update or delete'),
  scope: z.enum(scopes).optional().describe('For a repeating event: occurrence (default), following or series'),
  title: z.string().min(1).optional().describe('Event title, for create or update'),
  start: moment.optional().describe('Day (2026-11-07) or local time (2026-11-07T13:00), for create or update'),
  end: moment.optional().describe('End day or time, for create or update'),
  zone: timeZone(z).optional().describe("Time zone of start and end, like Europe/Berlin (default: the user's)"),
  repeat: z.string().optional().describe('iCalendar RRULE like FREQ=WEEKLY;BYDAY=MO,WE, or empty text on update to stop repeating'),
  ...eventFields,
  response: z.enum(answers).optional().describe('Invitation answer for respond: accepted, declined or tentative'),
})

const group: ToolGroup = {
  name: 'calendar',
  label: 'Calendar',
  summary: "Read the user's calendars, find free time, and add, move, change or delete events and answer invitations",
  load: 'on-demand',
}

function need<T>(value: T | undefined, field: string, action: Action): T {
  if (value === undefined) throw new Error(`${action} requires ${field}.`)
  return value
}

function calendarTool(service: Calendars): Tool<typeof input> {
  return {
    name: 'calendar',
    description: "Read the user's calendars, find free time, manage events, and answer invitations.",
    group: 'calendar',
    input,
    act: ({ action }) => ({ effect: EFFECTS[action] }),
    run(given) {
      const { action } = given
      if (action === 'agenda') return runAgenda(service, given)
      if (action === 'free_time') {
        return runFreeTime(service, {
          from: need(given.from, 'from', action),
          to: need(given.to, 'to', action),
          minutes: need(given.minutes, 'minutes', action),
          day_start: given.day_start,
          day_end: given.day_end,
          people: given.people,
        })
      }
      if (action === 'create') {
        return runCreate(service, {
          ...given,
          title: need(given.title, 'title', action),
          start: need(given.start, 'start', action),
        })
      }
      if (action === 'update') {
        return runUpdate(service, {
          ...given,
          id: need(given.id, 'id', action),
          scope: given.scope ?? 'occurrence',
        })
      }
      if (action === 'delete') {
        return runDelete(service, {
          id: need(given.id, 'id', action),
          calendar: given.calendar,
          occurrence: given.occurrence,
          scope: given.scope ?? 'occurrence',
        })
      }
      return runRespond(service, {
        id: need(given.id, 'id', action),
        calendar: given.calendar,
        response: need(given.response, 'response', action),
      })
    },
  }
}

export { calendarTool, group }
