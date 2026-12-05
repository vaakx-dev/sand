import type { JobStatus, Morning, MorningLine } from '@sand/bots/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { div, span } from '@vaakx-dev/vrui'
import { momentOf } from './runs'
import { prose, statusMark } from './status'

interface Brief {
  lead: string
  show(line: MorningLine): void
}

const titleOf = ({ title, from }: MorningLine) => (from ? `${from.name} · ${title}` : title)

const asksUser = ({ status, from }: MorningLine) => status === 'needs' && !from

const lineText = (line: MorningLine, lead: string) => {
  const { status, text } = line
  const title = titleOf(line)
  switch (status) {
    case 'needs':
      return asksUser(line) ? `${title} needs you: ${text}` : `${title} is with ${lead}: ${text}`
    case 'paused':
      return `${title} is paused.`
    case 'on':
      return `${title}: ${text}`
  }
}

const noteText = (line: MorningLine, lead: string) => {
  const { status, text } = line
  switch (status) {
    case 'needs':
      return asksUser(line) ? `Needs you: ${text}` : `With ${lead}: ${text}`
    case 'paused':
      return 'Paused'
    case 'on':
      return text
  }
}

const lineLook = 'items-start gap-3 rounded-md px-2 py-1.5 hover:bg-neutral-800'

const leadMark = (kit: Kit, line: MorningLine) =>
  span({ class: 'mt-1 inline-flex shrink-0' }, asksUser(line) ? kit.stateIcon('waiting', 'sm', true) : span({ class: 'inline-flex text-neutral-500' }, kit.icon('right', 'sm')))

const summaryLine = (kit: Kit, line: MorningLine, brief: Brief) =>
  kit.rowButton(
    { class: lineLook, onClick: () => brief.show(line) },
    leadMark(kit, line),
    span({ class: 'flex min-w-0 flex-1 flex-col' }, prose(asksUser(line) ? 'text-neutral-100' : 'text-neutral-200', lineText(line, brief.lead))),
  )

const morningToday = (morning: Morning | undefined) => (morning && new Date(morning.at).toDateString() === new Date().toDateString() ? morning : undefined)

const morningSection = (kit: Kit, morning: Morning, brief: Brief) =>
  kit.pageSection(
    { title: 'This morning', action: kit.metaLine(momentOf(morning.at)) },
    div({ class: '-mx-2 flex flex-col' }, ...morning.lines.map(line => summaryLine(kit, line, brief))),
  )

const markStatus = (line: MorningLine): JobStatus => (line.status === 'needs' && !asksUser(line) ? 'on' : line.status)

const noteLine = (kit: Kit, line: MorningLine, brief: Brief) =>
  kit.rowButton(
    { class: lineLook, onClick: () => brief.show(line) },
    span({ class: 'mt-1 inline-flex shrink-0' }, statusMark(kit, markStatus(line))),
    span(
      { class: 'flex min-w-0 flex-1 flex-col' },
      span({ class: ['text-sm font-medium', line.status === 'paused' ? 'text-neutral-400' : 'text-neutral-100'] }, titleOf(line)),
      prose('text-neutral-400', noteText(line, brief.lead)),
    ),
    span({ class: 'mt-1 inline-flex shrink-0 text-neutral-500' }, kit.icon('right', 'sm')),
  )

const morningNote = (kit: Kit, lines: MorningLine[], brief: Brief) =>
  div(
    { class: 'my-3 flex min-w-0 flex-col gap-1' },
    div({ class: 'flex items-center gap-2 text-neutral-400' }, kit.icon('list-checks', 'sm'), kit.metaLine('This morning’s jobs')),
    div({ class: '-mx-2 flex flex-col' }, ...lines.map(line => noteLine(kit, line, brief))),
  )

export { morningNote, morningSection, morningToday, type Brief }
