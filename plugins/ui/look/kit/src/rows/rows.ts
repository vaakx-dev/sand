import { div, list, type Child, type Derive, type Props, type Sig } from '@vaakx-dev/vrui'
import { rowButton } from '../buttons/button'
import { metaLook, rowNameLook } from '../heads/text'
import { opensMark } from '../marks/marks'
import { banner } from '../notes/banner'
import { surfaceFill } from '../surface'
import { resetButton, type Reset } from './reset'

const rowShell = 'px-3 py-2'

export type SettingsRowProps = Omit<Props<HTMLDivElement>, 'title'> & {
  title: Child
  detail?: Child
  lead?: Child
  reset?: Reset
  onOpen?: () => void
}

interface LabelParts {
  title: Child
  detail?: Child
  reset?: Reset
}

const rowLabel = ({ title, detail, reset }: LabelParts) =>
  div(
    { class: 'flex min-w-24 flex-1 flex-col gap-px' },
    div({ class: 'flex min-w-0 items-center gap-1' }, div({ class: ['min-w-0', rowNameLook] }, title), reset ? resetButton(reset) : null),
    detail ? div({ class: metaLook }, detail) : null,
  )

const openerHover = surfaceFill('group').hover

const opener = (onOpen: () => void, label: HTMLElement) =>
  rowButton({ class: ['ui-row -mx-2 -my-1.5 flex-1 gap-3 px-2 py-1.5 transition-colors', openerHover], onClick: onOpen }, label, opensMark())

const switchIn = (controls: Child[]) => {
  const switches = controls.filter(
    (control): control is HTMLButtonElement => control instanceof HTMLButtonElement && control.getAttribute('role') === 'switch',
  )
  return switches.length === 1 ? switches[0] : undefined
}

const toggleRowClick = (toggle: HTMLButtonElement) => (event: MouseEvent) => {
  const target = event.target as Element | null
  if (target?.closest('button, a, input, select, textarea, [role="button"], [role="switch"]')) return
  if (!toggle.disabled) toggle.click()
}

export const settingsRow = ({ title, detail, lead, reset, onOpen, class: extra, ...props }: SettingsRowProps, ...controls: Child[]) => {
  const shown = controls.filter(control => control !== null && control !== undefined)
  const label = rowLabel({ title, detail, reset })
  const toggle = !onOpen && !props.onClick ? switchIn(shown) : undefined
  return div(
    {
      ...props,
      ...(toggle && { onClick: toggleRowClick(toggle) }),
      class: [
        'flex flex-wrap items-center gap-x-4 gap-y-1.5',
        rowShell,
        toggle && ['min-h-12 cursor-pointer transition-colors sm:min-h-10', openerHover],
        extra,
      ],
    },
    lead ?? null,
    onOpen ? opener(onOpen, label) : label,
    shown.length ? div({ class: 'ml-auto flex shrink-0 flex-wrap items-center gap-2' }, ...shown) : null,
  )
}

export const sectionRow = (props: Props<HTMLDivElement>, ...children: Child[]) => div({ ...props, class: ['flex items-start gap-3', rowShell] }, ...children)

export const rowList = <T, K>(items: Sig<T[]> | Derive<T[]>, key: (item: T) => K, row: (item: Sig<T>) => HTMLElement) =>
  list(items, key, row, div({ class: 'contents' }))

export const rowDetail = (...children: Child[]) => div({ class: 'flex min-w-0 flex-col gap-2 px-3 pb-2' }, ...children)

export const rowWarning = (text: Child, ...actions: Child[]) =>
  rowDetail(
    banner({ tone: 'warning', title: text, actions }),
  )
