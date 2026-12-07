import { div, p, section, span, type Child, type Props } from '@vaakx-dev/vrui'
import { sectionTitle } from '../heads/text'
import { resetButton, type Reset } from './reset'

interface Head {
  title?: Child
  note?: Child
  action?: Child
  reset?: Reset
}

export type SectionProps = Omit<Props<HTMLElement>, 'title'> & Head

const titleLine = (title: Child, reset?: Reset) => div({ class: 'flex min-w-0 items-center gap-1' }, sectionTitle(title), reset ? resetButton(reset) : null)

const sectionHead = ({ title, note, action, reset }: Head) =>
  div(
    { class: 'mb-1.5 flex min-w-0 items-center gap-2 px-1' },
    div({ class: 'flex min-w-0 flex-1 flex-col gap-px' }, title ? titleLine(title, reset) : null, note ? p({ class: 'ui-section-meta text-neutral-500' }, note) : null),
    action ? span({ class: 'flex shrink-0 items-center gap-2' }, action) : null,
  )

export const pageSection = ({ title, note, action, reset, class: extra, ...props }: SectionProps, ...rows: Child[]) =>
  section(
    { ...props, class: ['flex min-w-0 flex-col', extra] },
    title || note || action ? sectionHead({ title, note, action, reset }) : null,
    div({ class: 'ui-panel ui-divider-list flex min-w-0 flex-col overflow-hidden bg-neutral-950' }, ...rows),
  )
