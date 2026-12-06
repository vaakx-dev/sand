import type { JobStatus, MorningLine } from '@sand/bots/contract'
import type { Kit } from '@sand/ui-kit/contract'
import { div, span, type Child } from '@vaakx-dev/vrui'

interface Brief {
  lead: string
  show(line: MorningLine): void
}

function statusMark(kit: Kit, status: JobStatus) {
  switch (status) {
    case 'needs':
      return kit.stateIcon('waiting', 'sm', true)
    case 'paused':
      return kit.stateIcon('idle')
    case 'on':
      return kit.stateIcon('done')
  }
}

function prose(tone: string, ...children: Child[]) {
  return span({ class: ['min-w-0 text-sm leading-relaxed wrap-anywhere', tone] }, ...children)
}

function noteText({ status, text }: MorningLine) {
  switch (status) {
    case 'needs':
      return `Needs you: ${text}`
    case 'paused':
      return 'Paused'
    case 'on':
      return text
  }
}

const LINE_LOOK = 'items-start gap-3 rounded-md px-2 py-1.5 hover:bg-neutral-800'

function noteLine(kit: Kit, line: MorningLine, brief: Brief) {
  return kit.rowButton(
    { class: LINE_LOOK, onClick: () => brief.show(line) },
    span({ class: 'mt-1 inline-flex shrink-0' }, statusMark(kit, line.status)),
    span(
      { class: 'flex min-w-0 flex-1 flex-col' },
      span({ class: ['text-sm font-medium', line.status === 'paused' ? 'text-neutral-400' : 'text-neutral-100'] }, line.title),
      prose('text-neutral-400', noteText(line)),
    ),
    span({ class: 'mt-1 inline-flex shrink-0 text-neutral-500' }, kit.icon('right', 'sm')),
  )
}

function morningNote(kit: Kit, lines: MorningLine[], brief: Brief) {
  return div(
    { class: 'my-3 flex min-w-0 flex-col gap-1' },
    div({ class: 'flex items-center gap-2 text-neutral-400' }, kit.icon('list-checks', 'sm'), kit.metaLine('This morning’s jobs')),
    div({ class: '-mx-2 flex flex-col' }, ...lines.map(line => noteLine(kit, line, brief))),
  )
}

export { morningNote, type Brief }
