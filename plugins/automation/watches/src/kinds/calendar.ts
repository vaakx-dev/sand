import { bounds, expand, instant, isDate, readCalendar, whenKey, type Event, type Span } from '@sand/ical'
import { clip, oneLine } from '@sand/util'
import { z } from 'zod'
import type { Change, Kind, KindContext } from '../contract'
import { fetchText, fileText, poll } from './poll'

const linkPattern = /^(https?|webcals?):\/\//i
const detailMost = 2_000

const input = z.object({
  source: z.string().trim().min(1).describe('An .ics link (https:// or webcal://) or file path'),
  lookahead_hours: z.number().positive().max(24 * 14).default(24).describe('Report events starting within this many hours'),
  every_minutes: z.number().int().min(5).default(15).describe('How often to check, in minutes'),
})

const tracked = z.object({ title: z.string(), hash: z.string(), last: z.number().nullable() })
type Tracked = z.output<typeof tracked>

const seen = z.object({ events: z.record(z.string(), tracked), announced: z.array(z.string()) })
type Seen = z.output<typeof seen>

const readSource = async (source: string, signal: AbortSignal) => {
  if (linkPattern.test(source)) return fetchText(source.replace(/^webcal/i, 'http'), signal, { accept: 'text/calendar' })
  return fileText(source)
}

const eventKey = (event: Event) => (event.original ? `${event.uid}~${whenKey(event.original)}` : event.uid)

const fingerprint = ({ title, start, end, recurrence, location, status }: Event) => String(Bun.hash(JSON.stringify({ title, start, end, recurrence, location, status })))

const dateText = (date: string) => Temporal.PlainDate.from(date).toLocaleString('en', { weekday: 'short', day: 'numeric', month: 'short' })

const timeText = (ms: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone).toLocaleString('en', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

const spanText = (span: Span, zone: string) => (isDate(span.start) ? `${dateText(span.start.date)}, all day` : `${timeText(span.from, zone)} to ${timeText(span.to, zone)}`)

const eventText = (event: Event, zone: string) => (isDate(event.start) ? dateText(event.start.date) : timeText(instant(event.start, zone), zone))

const titleOf = (event: Event) => oneLine(event.title || 'Untitled event', 120)

const detailOf = (when: string, event: Event) => [when, event.location && `Where: ${event.location}`, event.notes && clip(event.notes, detailMost)].filter(Boolean).join('\n')

const trackedOf = (events: Event[], now: number) => {
  const kept = events.map(event => [event, bounds(event).last] as const).filter(([, last]) => last === null || last > now)
  return new Map(kept.map(([event, last]) => [eventKey(event), { event, entry: { title: titleOf(event), hash: fingerprint(event), last } }]))
}

const editChanges = (before: Seen['events'], now: Map<string, { event: Event; entry: Tracked }>, at: number, from: string, zone: string) => {
  const changes: Change[] = []
  for (const [key, { event, entry }] of now) {
    const old = before[key]
    if (old?.hash === entry.hash) continue
    const when = eventText(event, zone)
    const verb = event.status === 'cancelled' ? 'Cancelled' : old ? 'Changed' : 'New event'
    if (verb === 'Cancelled' && !old && !event.original) continue
    changes.push({ at, from, key, summary: `${verb}: ${entry.title}, ${when}`, detail: detailOf(when, event) })
  }
  for (const [key, old] of Object.entries(before)) {
    if (now.has(key) || (old.last !== null && old.last <= at)) continue
    changes.push({ at, from, key, summary: `Cancelled: ${old.title}` })
  }
  return changes
}

const upcoming = (events: Event[], range: { from: number; to: number }, zone: string) => {
  const byUid = Map.groupBy(events, event => event.uid)
  return [...byUid.values()].flatMap(group => {
    const series = group.find(event => !event.original)
    const overrides = group.filter(event => event.original)
    const all = series ? expand(series, overrides, range, zone) : overrides.flatMap(override => expand(override, [], range, zone))
    return all.filter(({ event, span }) => event.status !== 'cancelled' && span.from >= range.from).map(instance => ({ ...instance, key: `${instance.event.uid}@${instance.span.from}` }))
  })
}

const check = async (source: string, lookaheadMs: number, context: KindContext) => {
  const zone = Temporal.Now.timeZoneId()
  const now = Date.now()
  const events = readCalendar(await readSource(source, context.signal), zone)
  const saved = seen.safeParse(context.state)
  const before = saved.success ? saved.data : undefined
  const current = trackedOf(events, now)
  const edits = before ? editChanges(before.events, current, now, source, zone) : []
  const soon = upcoming(events, { from: now, to: now + lookaheadMs }, zone)
  const announced = new Set(before?.announced)
  const starts = soon
    .filter(({ key }) => !announced.has(key))
    .map(({ event, span, key }): Change => ({ at: now, from: source, key, summary: `${titleOf(event)} starts ${isDate(span.start) ? spanText(span, zone) : timeText(span.from, zone)}`, detail: detailOf(spanText(span, zone), event) }))
  context.save({ events: Object.fromEntries([...current].map(([key, { entry }]) => [key, entry])), announced: soon.map(({ key }) => key) } satisfies Seen)
  for (const change of [...edits, ...starts]) context.emit(change)
}

export const calendar: Kind<typeof input> = {
  name: 'calendar',
  label: 'Calendar',
  description: 'Reports events from an .ics calendar that start soon, and events added, moved or cancelled',
  input,
  describe: ({ source }) => source,
  start({ source, lookahead_hours, every_minutes }, context) {
    poll(every_minutes, context, () => check(source, lookahead_hours * 3_600_000, context))
  },
}
