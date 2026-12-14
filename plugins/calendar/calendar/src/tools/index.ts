import type { Tool, ToolGroup } from '@sand/tools/contract'
import { z } from 'zod'
import { answers, scopes, timeZone, type Calendars } from '../contract'
import { runAgenda, runCreate, runDelete, runRespond, runUpdate } from './actions'
import { calendarField, eventFields, moment } from './find'
import { clock, runFreeTime } from './free'

const group: ToolGroup = {
  name: 'calendar',
  label: 'Calendar',
  summary: "Read the user's calendars, find free time, and add, move, change or delete events and answer invitations",
  load: 'on-demand',
}

const agendaInput = z.object({
  calendar: calendarField,
  from: moment.optional().describe('First day or time to include (default: now)'),
  to: moment.optional().describe('End day or time to include (default: 7 days after from)'),
})

const freeTimeInput = z.object({
  calendar: calendarField,
  from: moment.describe('First day or time to search'),
  to: moment.describe('End day or time to search'),
  minutes: z.number().int().min(5).max(1440).describe('Minimum free slot length in minutes'),
  day_start: clock.optional().describe('Earliest time of day (default 09:00)'),
  day_end: clock.optional().describe('Latest time of day (default 18:00)'),
  people: z.array(z.email()).optional().describe("Other people's emails whose busy times to respect"),
})

const sharedEventFields = {
  calendar: calendarField,
  end: moment.optional().describe('End day or time'),
  zone: timeZone(z).optional().describe("Time zone of start and end, like Europe/Berlin (default: the user's)"),
  repeat: z.string().optional().describe('iCalendar RRULE like FREQ=WEEKLY;BYDAY=MO,WE, or empty text on update to stop repeating'),
  ...eventFields,
}

const createInput = z.object({
  title: z.string().min(1).describe('Event title'),
  start: moment.describe('Day (2026-11-07) or local time (2026-11-07T13:00)'),
  ...sharedEventFields,
})

const updateInput = z.object({
  id: z.string().min(1).describe('Event id from calendar_agenda'),
  occurrence: moment.optional().describe('Occurrence start from calendar_agenda for a repeating event'),
  scope: z.enum(scopes).optional().describe('For a repeating event: occurrence (default), following or series'),
  title: z.string().min(1).optional().describe('Event title'),
  start: moment.optional().describe('Day (2026-11-07) or local time (2026-11-07T13:00)'),
  ...sharedEventFields,
})

const deleteInput = z.object({
  id: z.string().min(1).describe('Event id from calendar_agenda'),
  calendar: calendarField,
  occurrence: moment.optional().describe('Occurrence start from calendar_agenda for a repeating event'),
  scope: z.enum(scopes).optional().describe('For a repeating event: occurrence (default), following or series'),
})

const respondInput = z.object({
  id: z.string().min(1).describe('Event id from calendar_agenda'),
  calendar: calendarField,
  response: z.enum(answers).describe('Invitation answer: accepted, declined or tentative'),
})

const defineTool = <S extends z.ZodType>(tool: Tool<S>): Tool => tool

function calendarTools(service: Calendars): Tool[] {
  return [
    defineTool({
      name: 'calendar_agenda',
      description: "Read upcoming events from the user's calendars.",
      group: 'calendar',
      input: agendaInput,
      effect: 'read',
      run: given => runAgenda(service, given),
    }),
    defineTool({
      name: 'calendar_free_time',
      description: "Find open time slots across the user's calendars and optional attendees.",
      group: 'calendar',
      input: freeTimeInput,
      effect: 'read',
      run: given => runFreeTime(service, given),
    }),
    defineTool({
      name: 'calendar_event_create',
      description: 'Add a new event to a calendar.',
      group: 'calendar',
      input: createInput,
      effect: 'write',
      run: given => runCreate(service, given),
    }),
    defineTool({
      name: 'calendar_event_update',
      description: 'Move or change an existing calendar event.',
      group: 'calendar',
      input: updateInput,
      effect: 'write',
      run: given => runUpdate(service, { ...given, scope: given.scope ?? 'occurrence' }),
    }),
    defineTool({
      name: 'calendar_event_delete',
      description: 'Delete an event or part of a repeating series from a calendar.',
      group: 'calendar',
      input: deleteInput,
      effect: 'delete',
      run: given => runDelete(service, { ...given, scope: given.scope ?? 'occurrence' }),
    }),
    defineTool({
      name: 'calendar_event_respond',
      description: 'Accept, decline or tentatively answer a calendar invitation.',
      group: 'calendar',
      input: respondInput,
      effect: 'send',
      run: given => runRespond(service, given),
    }),
  ]
}

export { calendarTools, group }
