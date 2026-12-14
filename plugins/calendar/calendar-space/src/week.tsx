import { useRef, useState, useEffect, useLayoutEffect, type ReactNode, type CSSProperties } from 'react'
import { useSignal, onInterval } from '@sand/reactive'
import { eventKey } from './model'
import { Waiting } from './agenda'
import type { Calendar, Occurrence } from '@sand/calendar/contract'
import type { Kit } from '@sand/ui-kit/contract'

import { addDays, clockLabel, dayMs, days, hourLabel, isAllDay, startOfDay, weekdayLabel } from './days'
import type { CalendarModel } from './model'

export interface WeekParts {
  open(event: Occurrence): void
  addAt(at: number): void
}

type Tint = (event: Occurrence) => string | undefined

const hour = 48

const minute = 60_000

const shortest = 30 * minute

const blockLook = 'group overflow-hidden rounded-md text-left text-neutral-100'

const tintOf = (calendars: Calendar[]): Tint => {
  const colors = new Map(calendars.flatMap(calendar => (calendar.color ? [[calendar.id, calendar.color] as const] : [])))
  return event => colors.get(event.calendar)
}

const fill = (color: string | undefined) => (color ? { background: `color-mix(in srgb, ${color} 32%, transparent)` } : {})

interface Placed {
  event: Occurrence
  lane: number
  lanes: number
}

const lanesOf = (events: Occurrence[]): Placed[] => {
  const placed: Placed[] = []
  let cluster: Placed[] = []
  let ends: number[] = []
  const close = () => {
    for (const one of cluster) one.lanes = ends.length
    cluster = []
    ends = []
  }
  const shownEnd = (event: Occurrence) => Math.max(event.to, event.from + shortest)
  for (const event of events.toSorted((a, b) => a.from - b.from || b.to - a.to)) {
    if (cluster.length && event.from >= Math.max(...ends)) close()
    const free = ends.findIndex(end => end <= event.from)
    const lane = free < 0 ? ends.length : free
    ends[lane] = shownEnd(event)
    const one = { event, lane, lanes: 1 }
    cluster.push(one)
    placed.push(one)
  }
  close()
  return placed
}

const lineHeight = 20

const clamps = ['line-clamp-1', 'line-clamp-2', 'line-clamp-3', 'line-clamp-4', 'line-clamp-5', 'line-clamp-6']

const meta = (text: string) => <span className="min-w-0 truncate text-xs text-neutral-500">{text}</span>
function blockButton(event: Occurrence, tint: Tint, open: WeekParts['open'], look: string, children: ReactNode, style?: CSSProperties) {
  const color = tint(event)
  return (
    <button
      key={eventKey(event)}
      type="button"
      title={event.title}
      onClick={() => open(event)}
      className={[blockLook, 'cursor-pointer outline-none', color ? '' : 'bg-neutral-800', look].join(' ')}
      style={{ ...style, ...fill(color) }}
    >
      <span className="pointer-events-none absolute inset-0 group-hover:bg-neutral-700/40" />
      <span className="relative flex min-w-0 flex-col">{children}</span>
    </button>
  )
}
function blockText(event: Occurrence, lines: number) {
  const timed = lines >= 3
  const titleLines = Math.min(clamps.length, timed ? lines - 1 : lines)
  return (
    <>
      <span className={'min-w-0 break-words ' + clamps[titleLines - 1]}>{event.title}</span>
      {timed && meta(clockLabel(event.from))}
    </>
  )
}
const block = ({ event, lane, lanes }: Placed, day: number, tint: Tint, open: (event: Occurrence) => void) => {
  const top = Math.max(0, (event.from - day) / minute)
  const bottom = Math.min(24 * 60, (Math.max(event.to, event.from + shortest) - day) / minute)
  const height = ((bottom - top) * hour) / 60 - 2

  return blockButton(event, tint, open, 'absolute flex flex-col px-1.5 py-px', blockText(event, Math.max(1, Math.floor(height / lineHeight))), {
    top: `${(top * hour) / 60}px`,
    height: `${height}px`,
    left: `${(lane / lanes) * 100}%`,
    width: `calc(${100 / lanes}% - 2px)`,
  })
}
const dayHead = (day: number) => (
  <div key={day} className="flex min-w-0 flex-1 flex-col items-center gap-1 pt-1 pb-2">
    {meta(weekdayLabel(day))}
    <span
      className={
        'flex h-6 w-6 items-center justify-center rounded-full tabular-nums ' +
        (startOfDay(Date.now()) === day ? 'bg-accent-500 font-medium text-accent-950' : 'text-neutral-100')
      }
    >
      {new Date(day).getDate()}
    </span>
  </div>
)
function NowLine({ day }: { day: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => onInterval(() => setNow(Date.now()), 60000), [])
  if (startOfDay(now) !== day) return null
  return (
    <div className="pointer-events-none absolute inset-x-0 flex items-center" style={{ top: ((now - day) / minute / 60) * hour }}>
      <span className="-ml-1 h-2 w-2 shrink-0 rounded-full bg-accent-500" />
      <span className="h-px flex-1 bg-accent-500" />
    </div>
  )
}
const overlapping = (events: Occurrence[], day: number) => events.filter(event => event.from < addDays(day, 1) && event.to > day)

const marks = Array.from({ length: 23 }, (_, i) => i + 1)
export function Week({ kit, model, open, addAt }: WeekParts & { kit: Kit; model: CalendarModel }) {
  const shown = useSignal(model.shown)
  const tint = tintOf(useSignal(model.calendars))
  const body = useRef<HTMLDivElement>(null)
  const ready = shown?.mode === 'week'
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 7 * hour - 12
  }, [ready])
  if (!ready) return <Waiting kit={kit} model={model} />
  const { from, to, events } = shown
  const week = days(from, Math.round((to - from) / dayMs))
  const allDay = events.filter(event => isAllDay(event.start))
  const timed = events.filter(event => !isAllDay(event.start))

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col pr-2 pb-1">
        <div className="flex">
          <div className="w-12 shrink-0" />
          {week.map(dayHead)}
        </div>
        {!!allDay.length && (
          <div className="flex pb-1">
            <div className="w-12 shrink-0" />
            {week.map(day => (
              <div key={day} className="flex min-w-0 flex-1 flex-col gap-px px-px">
                {overlapping(allDay, day).map(event =>
                  blockButton(
                    event,
                    tint,
                    open,
                    'relative flex min-w-0 px-1.5',
                    <span className="min-w-0 truncate text-sm font-medium text-neutral-200">{event.title}</span>,
                  ),
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      <div ref={body} className="flex min-h-0 flex-1 overflow-auto overscroll-contain pr-2">
        <div className="relative w-12 shrink-0" style={{ height: 24 * hour }}>
          {marks.map(mark => (
            <span key={mark} className="absolute right-2 flex -translate-y-1/2" style={{ top: mark * hour }}>
              {meta(hourLabel(new Date(2000, 0, 1, mark).getTime()))}
            </span>
          ))}
        </div>
        {week.map(day => (
          <div
            key={day}
            className="relative min-w-0 flex-1"
            style={{ height: 24 * hour }}
            onClick={event => {
              if (event.target !== event.currentTarget) return
              const half = Math.floor(((event.clientY - event.currentTarget.getBoundingClientRect().top) / hour) * 2)
              addAt(day + half * 30 * minute)
            }}
          >
            {marks.map(mark => (
              <div key={mark} className="absolute inset-x-0 border-t border-neutral-800" style={{ top: mark * hour }} />
            ))}
            {lanesOf(overlapping(timed, day)).map(one => block(one, day, tint, open))}
            <NowLine day={day} />
          </div>
        ))}
      </div>
    </div>
  )
}
