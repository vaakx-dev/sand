import { createElement } from 'react'
import { iconButton, plainButton } from '../buttons/button'
import { icon, type IconName } from '../icons/lucide'
import { content, type Child, type Props } from '../live'
import { isMac } from '../page/platform'

export const text =
  (tag: 'div' | 'h1' | 'h2' | 'p' | 'span', className: string) =>
  (...children: Child[]) =>
    createElement(tag, { className }, content(children))
export const barTitle = text('h1', 'min-w-0 flex-1 truncate text-sm font-semibold text-neutral-100')
export const secondaryText = text('p', 'text-sm text-neutral-400')
export const rowTitle = text(
  'span',
  'min-w-0 truncate text-sm font-medium text-neutral-200 group-aria-current:text-neutral-100 group-aria-selected:text-neutral-100',
)
export const rowName = text('span', 'min-w-0 truncate text-sm font-medium text-neutral-100')
export const metaLine = text('span', 'min-w-0 truncate text-xs text-neutral-500')
export const monoMeta = text('span', 'min-w-0 truncate font-mono text-xs text-neutral-500')
export const textRule = text('div', 'my-4 flex min-w-0 items-center justify-center text-xs text-neutral-500')
export const countMark = text('span', 'shrink-0 font-normal tabular-nums text-xs text-neutral-500')
export const sectionHeading = text('h2', 'ui-section-head flex min-w-0 items-center gap-2 px-2 pt-1 pb-1')

export interface HeadingAction {
  icon: IconName
  label: string
  onClick(event: MouseEvent): void
}

export const groupHeading = (label: Child, action?: HeadingAction) =>
  sectionHeading(
    <span className="min-w-0 flex-1 truncate">{content(label)}</span>,
    action &&
      iconButton({ size: 'sm', title: action.label, 'aria-label': action.label, class: '-my-1 -mr-1', onClick: action.onClick }, icon(action.icon, 'sm')),
  )

export const titleButton = ({ class: extra, ...props }: Props<HTMLButtonElement>, title: Child) =>
  barTitle(
    plainButton(
      { ...props, class: ['group flex max-w-full min-w-0 items-center gap-1 rounded-sm', extra] },
      <span className="min-w-0 truncate">{content(title)}</span>,
      <span className="inline-flex shrink-0 text-neutral-500 group-hover:text-neutral-100">{icon('down', 14)}</span>,
    ),
  )

const keycap = text('span', 'ui-keycap inline-flex items-center justify-center px-1.5 font-mono text-xs')
const keyNames: Record<string, [mac: string, other: string]> = {
  mod: ['⌘', 'Ctrl'],
  cmd: ['⌘', 'Win'],
  meta: ['⌘', 'Win'],
  ctrl: ['⌃', 'Ctrl'],
  control: ['⌃', 'Ctrl'],
  alt: ['⌥', 'Alt'],
  option: ['⌥', 'Alt'],
  shift: ['⇧', 'Shift'],
  enter: ['↵', 'Enter'],
  escape: ['Esc', 'Esc'],
  backspace: ['⌫', 'Backspace'],
  space: ['Space', 'Space'],
  arrowup: ['↑', '↑'],
  arrowdown: ['↓', '↓'],
  arrowleft: ['←', '←'],
  arrowright: ['→', '→'],
}

const keyName = (key: string, mac: boolean) =>
  keyNames[key.toLowerCase()]?.[mac ? 0 : 1] ?? (key.length === 1 ? key.toUpperCase() : key[0]!.toUpperCase() + key.slice(1))

const chordLabel = (keys: string, mac = isMac()) => {
  const plus = keys.lastIndexOf('+', keys.length - 2)
  const parts = plus > 0 ? [...keys.slice(0, plus).split('+'), keys.slice(plus + 1)] : [keys]
  return parts.map(key => keyName(key, mac)).join(mac ? '' : ' ')
}

export const shortcutHint = (keys: string) => keycap(chordLabel(keys))
