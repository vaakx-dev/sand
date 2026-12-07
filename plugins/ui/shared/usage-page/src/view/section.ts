import { div, h2, section, type Child } from '@vaakx-dev/vrui'

const usageSection = (title: string, action: Child, ...body: Child[]) =>
  section(
    { class: 'flex min-w-0 flex-col' },
    div(
      { class: 'mb-2 flex flex-wrap items-center justify-between gap-2 px-1' },
      h2({ class: 'ui-section-head text-neutral-400' }, title),
      action,
    ),
    div({ class: 'flex min-w-0 flex-col gap-3' }, ...body),
  )

const usageTile = (extra: string, ...children: Child[]) =>
  div({ class: ['ui-tile flex flex-col bg-neutral-950', extra] }, ...children)

export { usageSection, usageTile }
