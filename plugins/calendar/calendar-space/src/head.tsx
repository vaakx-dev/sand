import { Control } from './integrations/root'
import { useRef } from 'react'
import type { Kit } from '@sand/ui-kit/contract'

import { addDays, monthsLabel } from './days'
import type { CalendarModel, Mode } from './model'

export interface HeadParts {
  phone(): boolean
  add(): void
  subscribe(): void
  report(error: unknown): void
}

const modes: { value: Mode; label: string; narrow: string }[] = [
  { value: 'agenda', label: 'Agenda', narrow: 'Agenda' },
  { value: 'week', label: 'Week', narrow: '3 days' },
]

const title = (model: CalendarModel, short: boolean) => {
  const { from, to } = model.range.get()
  return model.mode.get() === 'agenda' ? monthsLabel(from, addDays(from, 1), short) : monthsLabel(from, to, short)
}

const ownCalendar = (model: CalendarModel) => model.writable.get().find(calendar => calendar.provider === 'sand' && calendar.primary)

const viewMenu = (kit: Kit, model: CalendarModel, parts: HeadParts, pick: () => void) => {
  const { choiceItem, dropdown, menuItem, menuSeparator } = kit
  const run = (close: () => void, action: () => void) => () => {
    close()
    action()
  }
  const exportOwn = () => {
    const calendar = ownCalendar(model)
    if (calendar) model.exportFile(calendar).catch(parts.report)
  }
  const heading = () => title(model, parts.phone())
  return dropdown({
    class: 'flex-1',
    trigger: press => kit.titleButton({ title: 'Views and calendar files', ...press }, heading),
    items: close => [
      ...modes.map(({ value, label, narrow }) =>
        choiceItem({ selected: () => model.mode.get() === value, onClick: run(close, () => model.show(value)) }, model.narrow.get() ? narrow : label),
      ),
      menuSeparator(),
      menuItem({ onClick: run(close, pick) }, 'Import .ics'),
      ownCalendar(model) ? menuItem({ onClick: run(close, exportOwn) }, 'Export .ics') : null,
      ownCalendar(model) ? menuItem({ onClick: run(close, parts.subscribe) }, 'Subscription link') : null,
    ],
  })
}

export function Head({ kit, model, parts }: { kit: Kit; model: CalendarModel; parts: HeadParts }) {
  const picker = useRef<HTMLInputElement>(null)
  return (
    <>
      <Control build={() => viewMenu(kit, model, parts, () => picker.current?.click())} />
      <span className="flex shrink-0 items-center">
        <Control build={() => kit.iconButton({ title: 'Earlier', 'aria-label': 'Earlier', onClick: model.earlier }, kit.icon('left'))} />
        <Control build={() => kit.quietButton({ onClick: model.today }, 'Today')} />
        <Control build={() => kit.iconButton({ title: 'Later', 'aria-label': 'Later', onClick: model.later }, kit.icon('right'))} />
      </span>
      <Control build={() => kit.iconButton({ title: 'New event', 'aria-label': 'New event', onClick: parts.add }, kit.icon('plus'))} />
      <input
        type="file"
        accept=".ics,text/calendar"
        className="hidden"
        ref={picker}
        onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) model.importFile(file).catch(parts.report)
        }}
      />
    </>
  )
}
