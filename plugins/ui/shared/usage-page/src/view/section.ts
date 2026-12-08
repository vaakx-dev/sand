import { div, h2, section, type Child } from '@vaakx-dev/vrui'

const usageSection = (title: string, action: Child, ...body: Child[]) =>
  section(
    { class: 'flex min-w-0 flex-col' },
    div(
      { class: 'mb-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between' },
      h2({ class: 'ui-section-head px-1 text-neutral-400' }, title),
      action,
    ),
    div({ class: 'flex min-w-0 flex-col gap-3' }, ...body),
  )

const usageTile = (extra: string, ...children: Child[]) =>
  div({ class: ['ui-tile flex flex-col bg-neutral-950', extra] }, ...children)

export { usageSection, usageTile }
