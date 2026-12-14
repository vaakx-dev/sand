import { View } from '@tamagui/core'
import { useSignal } from '@sand/reactive'
import { Control } from './integrations/root'
import { eventKey } from './model'
import type { Calendar, Occurrence } from '@sand/calendar/contract'
import type { Kit } from '@sand/ui-kit/contract'

import { addDays, clockLabel, dayHeading, dayMs, days, isAllDay } from './days'
import type { CalendarModel, Shown } from './model'

export interface AgendaParts {
  open(event: Occurrence): void
  add(): void
}

const timeOf = (event: Occurrence, day: number) => {
  if (isAllDay(event.start)) return 'All day'
  if (event.from < day) return event.to < addDays(day, 1) ? `– ${clockLabel(event.to)}` : 'All day'
  return clockLabel(event.from)
}

const metaOf = (event: Occurrence, calendars: Calendar[]) => {
  const source = calendars.length > 1 ? calendars.find(calendar => calendar.id === event.calendar)?.name : undefined
  const invited = event.response === 'needs-action' ? 'Invited' : undefined
  return [invited, event.location, source].filter(Boolean).join(' · ') || undefined
}

interface Props {
  kit: Kit
  model: CalendarModel
}
export function Waiting({ kit, model }: Props) {
  const failure = useSignal(model.failure)
  return (
    <div className="px-4 py-4">
      <Control build={() => (failure ? kit.errorState({ text: failure, retry: model.retry }) : kit.loadingState())} />
    </div>
  )
}
const grouped = ({ from, to, events }: Shown) =>
  days(from, Math.round((to - from) / dayMs)).flatMap(day => {
    const end = addDays(day, 1)
    const found = events.filter(event => event.from < end && (event.to > day || event.from === day))
    return found.length ? [{ day, events: found }] : []
  })

export function Agenda({ kit, model, open, add }: Props & AgendaParts) {
  const shown = useSignal(model.shown)
  const calendars = useSignal(model.calendars)
  if (shown?.mode !== 'agenda') return <Waiting kit={kit} model={model} />
  const groups = grouped(shown)
  return (
    <div className="min-h-0 flex-1 overflow-auto overscroll-contain" style={{ scrollbarGutter: 'stable both-edges' }}>
      <div className="ui-page-column mx-auto w-full px-4 pt-4 pb-8 sm:px-6 sm:pt-5 sm:pb-12">
        <View minWidth={0} flexDirection="column" gap="$5">
          {!groups.length && <Control build={() => kit.emptyState({ text: 'Nothing in the next four weeks.', action: { label: 'New event', run: add } })} />}
          {groups.map(({ day, events }) => (
            <section key={day} className="flex flex-col">
              <Control build={() => kit.groupHeading(dayHeading(day))} />
              {events.map(event => {
                const meta = metaOf(event, calendars)
                const past = event.to <= Date.now()
                return (
                  <button
                    key={eventKey(event)}
                    type="button"
                    className="ui-row group flex min-h-8 w-full min-w-0 cursor-pointer items-center gap-3 px-2 py-1 text-left text-sm text-neutral-100 ring-inset outline-none transition-colors hover:bg-neutral-800/60 touch:min-h-12"
                    onClick={() => open(event)}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="min-w-0 truncate text-sm font-medium text-neutral-200">
                        <span className={'flex gap-4 ' + (past ? 'text-neutral-500' : '')}>
                          <span className={'w-20 shrink-0 tabular-nums ' + (past ? '' : 'text-neutral-400')}>{timeOf(event, day)}</span>
                          <span className="min-w-0 truncate">{event.title}</span>
                        </span>
                      </span>
                      {meta && <span className="min-w-0 truncate pl-24 text-xs text-neutral-500">{meta}</span>}
                    </span>
                  </button>
                )
              })}
            </section>
          ))}
        </View>
      </div>
    </div>
  )
}
