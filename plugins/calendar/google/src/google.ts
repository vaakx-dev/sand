import { calendarJsonCall } from '@sand/calendar/contract'
import type { Authorized } from '@sand/connections/contract'

export type Time = { date: string } | { dateTime: string; timeZone?: string }

export type Answer = 'needsAction' | 'accepted' | 'declined' | 'tentative'

export interface Attendee {
  email: string
  displayName?: string
  responseStatus: Answer
  optional?: boolean
  self?: boolean
  resource?: boolean
}

export interface Reminders {
  useDefault: boolean
  overrides?: { method: string; minutes: number }[]
}

export interface Item {
  id: string
  etag: string
  status: 'confirmed' | 'tentative' | 'cancelled'
  iCalUID?: string
  summary?: string
  description?: string
  location?: string
  start?: Time
  end?: Time
  recurrence?: string[]
  recurringEventId?: string
  originalStartTime?: Time
  organizer?: { email: string; displayName?: string }
  attendees?: Attendee[]
  transparency?: 'opaque' | 'transparent'
  reminders?: Reminders
  sequence?: number
}

export interface Events {
  timeZone: string
  items: Item[]
  nextPageToken?: string
  nextSyncToken?: string
}

export interface Entry {
  id: string
  summary: string
  summaryOverride?: string
  timeZone: string
  backgroundColor?: string
  accessRole: 'freeBusyReader' | 'reader' | 'writer' | 'owner'
  primary?: boolean
  hidden?: boolean
  deleted?: boolean
}

export interface Entries {
  items: Entry[]
  nextPageToken?: string
}

export interface FreeBusy {
  calendars: Record<string, { busy?: { start: string; end: string }[] }>
}

export interface Call {
  method?: string
  body?: unknown
  etag?: string
  signal?: AbortSignal
}

export const call = <T>(fetch: Authorized, url: string | URL, options: Call = {}): Promise<T> =>
  calendarJsonCall<T>(fetch, url, { provider: 'Google Calendar', ...options })
