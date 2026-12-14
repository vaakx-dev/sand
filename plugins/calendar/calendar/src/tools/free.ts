import { z } from 'zod'
import type { Busy, Calendars } from '../contract'
import { instantOf, localZone, pickCalendar } from './find'
import { clockText, dayText } from './format'

interface FreeTimeInput {
  calendar?: string
  from: string
  to: string
  minutes: number
  day_start?: string
  day_end?: string
  people?: string[]
}

const MAX_SHOWN = 30
const DEFAULT_DAY_START = '09:00'
const DEFAULT_DAY_END = '18:00'

const clock = z.string().regex(/^\d{2}:\d{2}$/, 'Use 24-hour times like 09:00')

function gaps(window: Busy, busy: Busy[]) {
  const free: Busy[] = []
  let at = window.from
  for (const span of busy) {
    if (span.to <= at || span.from >= window.to) continue
    if (span.from > at) free.push({ from: at, to: span.from })
    at = Math.max(at, span.to)
  }
  if (at < window.to) free.push({ from: at, to: window.to })
  return free
}

function windows(from: number, to: number, zone: string, dayStart: string, dayEnd: string) {
  const found: Busy[] = []
  const last = Temporal.Instant.fromEpochMilliseconds(to).toZonedDateTimeISO(zone).toPlainDate()
  for (let day = Temporal.Instant.fromEpochMilliseconds(from).toZonedDateTimeISO(zone).toPlainDate(); Temporal.PlainDate.compare(day, last) <= 0; day = day.add({ days: 1 })) {
    const open = instantOf(`${day}T${dayStart}`, zone)
    const close = instantOf(`${day}T${dayEnd}`, zone)
    if (close > open) found.push({ from: Math.max(open, from), to: Math.min(close, to) })
  }
  return found.filter(window => window.to > window.from)
}

async function runFreeTime(service: Calendars, { calendar, from, to, minutes, day_start = DEFAULT_DAY_START, day_end = DEFAULT_DAY_END, people }: FreeTimeInput) {
  const zone = localZone()
  const range = { from: instantOf(from, zone), to: instantOf(to, zone) }
  const chosen = pickCalendar(service, calendar)
  const theirs = people?.length ? Object.values(await service.freeBusy(people, range)).flat() : []
  const busy = [...service.busy({ ...range, zone, ...(chosen && { calendars: [chosen.id] }) }), ...theirs].sort((a, b) => a.from - b.from)
  const free = windows(range.from, range.to, zone, day_start, day_end)
    .flatMap(window => gaps(window, busy))
    .filter(gap => gap.to - gap.from >= minutes * 60_000)
  if (!free.length) return `No free time of ${minutes} minutes between ${from} and ${to}.`
  const lines = free.slice(0, MAX_SHOWN).map(gap => `- ${dayText(gap.from, zone)} ${clockText(gap.from, zone)}–${clockText(gap.to, zone)}`)
  const more = free.length > MAX_SHOWN ? [`…and ${free.length - MAX_SHOWN} more`] : []
  return [`Free times in ${zone}:`, ...lines, ...more].join('\n')
}

export { clock, runFreeTime }
