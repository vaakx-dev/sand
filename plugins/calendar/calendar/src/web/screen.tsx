import type { Occurrence, Target } from '../contract'
import type { Route, Shell } from '@sand/ui-shell/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { effect, resizeObserver, sig, untrack, useSignal } from '@sand/reactive'
import { useEffect, useRef } from 'react'
import { Agenda } from './agenda'
import { detailSheet } from './detail'
import { formSheet, type FormParts } from './form'
import { Head } from './head'
import type { CalendarModel } from './model'
import { subscribeSheet } from './subscribe'
import { Week } from './week'

interface ScreenParts {
  kit: Kit
  model: CalendarModel
  shell: Shell
  report(error: unknown): void
}

const narrowBelow = 560

const targetOf = (event: Occurrence): Target => ({ calendar: event.calendar, id: event.id, ...(event.original && { original: event.original }) })

const leaveEvent = (found: Shell, key: string) => {
  const { tab, ...rest } = found.current()
  if (tab === key) found.open(rest, { replace: true })
}

const calendarScreen = ({ kit, model, shell: found, report }: ScreenParts, route: () => Route, place: 'head' | 'main') => {
  const form = (parts: Pick<FormParts, 'edit' | 'at'>) => found.sheet(formSheet(kit, { ...parts, calendars: model.writable.get(), create: model.create }))
  const add = (at?: number) => form(at === undefined ? {} : { at })
  const edit = (event: Occurrence) => form({ edit: { event, update: (patch, scope) => model.update(targetOf(event), patch, scope) } })

  const detail = (event: Occurrence) =>
    detailSheet(kit, {
      event,
      calendar: model.calendars.get().find(calendar => calendar.id === event.calendar),
      showCalendar: model.calendars.get().length > 1,
      edit: () => edit(event),
      remove: scope => model.remove(targetOf(event), scope),
      respond: response => model.respond(targetOf(event), response),
    })
  const open = (event: Occurrence) => found.sheet(detail(event))
  const openRouted = (event: Occurrence, key: string) => {
    const spec = detail(event)
    found.sheet({
      ...spec,
      onClose: () => leaveEvent(found, key),
    })
  }

  const subscribe = () => {
    const link = sig<string | Error | undefined>(undefined)
    const own = model.writable.get().find(calendar => calendar.provider === 'sand' && calendar.primary)
    if (own) model.feed(own).then(url => link.set(url), error => link.set(error instanceof Error ? error : new Error(String(error))))
    else link.set(new Error('No primary calendar available.'))
    found.sheet(subscribeSheet(kit, link))
  }

  if (place === 'head') return <Head kit={kit} model={model} parts={{ phone: () => found.state() === 'phone', add: () => add(), subscribe, report }} />
  return <Main {...{ kit, model, route, open, add, openRouted }} />
}
interface MainProps {
  kit: Kit
  model: CalendarModel
  route: () => Route
  open: (event: Occurrence) => void
  add: (at?: number) => void
  openRouted: (event: Occurrence, key: string) => void
}
function Main({ kit, model, route, open, add, openRouted }: MainProps) {
  const ref = useRef<HTMLDivElement>(null)
  const mode = useSignal(model.mode)
  const opened = useRef<string | undefined>(undefined)
  useEffect(() => {
    model.open()
    const observer = resizeObserver(ref.current!, ([entry]) => {
      const width = entry?.contentRect.width ?? 0
      if (width > 0) model.narrow.set(width < narrowBelow)
    })
    return () => observer.disconnect()
  }, [model])
  useEffect(
    () =>
      effect(() => {
        const key = route().tab
        if (key === opened.current) return
        const event = key && model.find(key)
        if (key && !event) return
        opened.current = key
        if (key && event) untrack(() => openRouted(event, key))
      }),
    [route, model, openRouted],
  )
  return (
    <div ref={ref} className="flex h-full min-h-0 flex-1 flex-col">
      {mode === 'agenda' ? <Agenda kit={kit} model={model} open={open} add={add} /> : <Week kit={kit} model={model} open={open} addAt={add} />}
    </div>
  )
}
export { calendarScreen }
