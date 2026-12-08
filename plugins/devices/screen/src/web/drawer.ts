import { button, div, option, p, select, show, span, type Child } from '@vaakx-dev/vrui'
import { actionButton } from './controls'

interface CrashCardProps {
  heading: string
  summary: string
  onSend: () => void
}

interface LogRowProps {
  ts: string
  levelLabel: string
  levelClass: string
  source: string
  message: string
}

interface LogLevelSelectProps<T extends string> {
  levels: readonly T[]
  current: () => T
  onChange: (next: T) => void
}

interface DrawerTabButtonProps {
  label: string
  active: () => boolean
  badge?: () => number
  onClick: () => void
}

const shortTs = (ts: string) => ts.match(/\d{2}:\d{2}:\d{2}/)?.[0] ?? ts

const crashCard = ({ heading, summary, onSend }: CrashCardProps) =>
  div(
    { class: 'flex flex-col gap-1 rounded-md border border-danger-500/40 bg-danger-950/30 p-2 text-xs' },
    div(
      { class: 'flex items-center justify-between gap-2' },
      span({ class: 'min-w-0 truncate font-semibold text-danger-400' }, heading),
      actionButton({ label: 'Send crash to chat', tone: 'primary', onClick: onSend }),
    ),
    p({ class: 'line-clamp-2 font-mono text-xs text-neutral-200' }, summary),
  )

const logRow = ({ ts, levelLabel, levelClass, source, message }: LogRowProps) =>
  div(
    { class: 'flex items-baseline gap-1.5 font-mono text-xs leading-snug' },
    span({ class: 'shrink-0 text-neutral-500 tabular-nums' }, shortTs(ts)),
    span({ class: ['w-3 shrink-0 text-center', levelClass] }, levelLabel),
    span({ class: 'w-24 shrink-0 truncate text-neutral-400' }, source),
    span({ class: 'min-w-0 flex-1 break-words text-neutral-200' }, message),
  )

const logLevelSelect = <T extends string>({ levels, current, onChange }: LogLevelSelectProps<T>) =>
  select(
    {
      'aria-label': 'Minimum log level',
      class: 'ui-input h-6 rounded px-1.5 text-xs text-neutral-100',
      onChange: event => onChange((event.currentTarget as HTMLSelectElement).value as T),
    },
    ...levels.map(level => option({ value: level, selected: () => current() === level }, level)),
  )

const logDrawerBody = (...children: Child[]) =>
  div({ class: 'flex min-h-0 flex-1 flex-col gap-1.5 p-2' }, ...children)

const logScrollBox = (empty: () => boolean, content: Child) =>
  div(
    { class: 'min-h-0 flex-1 overflow-y-auto rounded-md border border-neutral-800 bg-neutral-950 p-1.5' },
    show(empty, () => p({ class: 'py-4 text-center text-xs text-neutral-500' }, 'No log entries matching filter')),
    content,
  )

const toolsBody = (...children: Child[]) =>
  div({ class: 'flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2 text-xs' }, ...children)

const toolsCard = (...children: Child[]) =>
  div({ class: 'flex flex-col gap-1.5 rounded-md border border-neutral-800 bg-neutral-900 p-2' }, ...children)

const drawerTabButton = ({ label, active, badge, onClick }: DrawerTabButtonProps) =>
  button(
    {
      type: 'button',
      class: () => [
        'inline-flex h-6 items-center gap-1 rounded px-2 text-xs leading-none font-medium',
        active() ? 'bg-neutral-800 text-neutral-100' : 'text-neutral-400 hover:text-neutral-200',
      ],
      onClick,
    },
    label,
    badge
      ? show(
          () => badge() > 0,
          () => span({ class: 'rounded bg-danger-500/20 px-1 text-xs font-semibold text-danger-400 tabular-nums' }, () => String(badge())),
        )
      : undefined,
  )

export {
  crashCard,
  drawerTabButton,
  logDrawerBody,
  logLevelSelect,
  logRow,
  logScrollBox,
  toolsBody,
  toolsCard,
  type CrashCardProps,
  type DrawerTabButtonProps,
  type LogLevelSelectProps,
  type LogRowProps,
}
