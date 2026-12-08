import { div, read, span, type Child, type MaybeReactive, type Props } from '@vaakx-dev/vrui'
import { rowButton } from '../buttons/button'
import { largeRowTitle, metaLine, metaLook, plainRowTitle, rowName, rowTitle } from '../heads/text'
import { opensMark } from '../marks/marks'
import { choiceCheck } from '../menus/menu-item'
import { placeLook, type Surface } from '../surface'

export type ListRowProps = Omit<Props<HTMLButtonElement>, 'title'> & {
  title: Child
  overline?: Child
  meta?: Child
  lead?: Child
  trail?: Child
  opens?: boolean
  actions?: Child
  current?: MaybeReactive<boolean>
  selected?: MaybeReactive<boolean>
  expanded?: MaybeReactive<boolean>
  tone?: 'danger'
  touch?: boolean
  large?: boolean
  surface?: Surface
}

const compact = 'ui-row min-h-8 px-2 touch:min-h-12'

const shapes: Record<Surface, string> = { page: compact, raised: compact, group: 'ui-row px-3 py-1.5 touch:min-h-12' }

const titleOf = (surface: Surface, tone: ListRowProps['tone'], large: boolean) => {
  if (tone === 'danger') return plainRowTitle
  if (surface === 'group') return rowName
  return large ? largeRowTitle : rowTitle
}

const metaOf = (large: boolean, meta: Child) => (large ? span({ class: 'truncate text-sm text-neutral-500' }, meta) : metaLine(meta))

const dangerText = 'text-danger-400 hover:text-danger-400 aria-current:text-danger-400 aria-selected:text-danger-400 aria-pressed:text-danger-400'

const flag = (name: string, value: MaybeReactive<boolean> | undefined) => (value === undefined ? {} : { [name]: () => String(read(value)) })

const wrap = (row: HTMLElement, surface: Surface, actions: Child | undefined) =>
  div(
    { class: ['flex min-w-0 items-center gap-1', surface === 'group' && actions !== undefined && 'pr-1'] },
    row,
    actions === undefined ? null : span({ class: 'flex shrink-0 items-center gap-1' }, actions),
  )

export const listRow = ({ title, overline, meta, lead, trail, opens = false, actions, current, selected, expanded, tone, touch, large = false, surface = 'page', class: extra, ...props }: ListRowProps) => {
  const look = placeLook(false, surface, 'text-neutral-100', false)
  const row = rowButton(
    {
      ...(current !== undefined && { 'aria-current': () => (read(current) ? 'true' : 'false') }),
      ...flag('aria-expanded', expanded),
      ...props,
      class: [
        'group gap-3 py-1 text-sm ring-inset transition-colors',
        shapes[surface],
        touch && 'touch:min-h-12',
        actions !== undefined && 'flex-1',
        look,
        tone === 'danger' && dangerText,
        extra,
      ],
    },
    lead ? span({ class: 'inline-flex shrink-0 text-neutral-400' }, lead) : null,
    div({ class: 'flex min-w-0 flex-1 flex-col' }, overline ? metaLine(overline) : null, titleOf(surface, tone, large)(title), meta ? metaOf(large, meta) : null),
    trail ? span({ class: ['flex shrink-0 items-center gap-2', metaLook] }, trail) : null,
    opens ? opensMark() : null,
    selected === undefined ? null : choiceCheck(selected),
  )
  return actions === undefined && surface !== 'group' ? row : wrap(row, surface, actions)
}
