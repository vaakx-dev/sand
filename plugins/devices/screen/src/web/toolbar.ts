import { button, div, span, type Child, type MaybeReactive } from '@vaakx-dev/vrui'

interface DevicePickerProps {
  title: string
  active: () => boolean
  label: () => string
  onClick: (event: MouseEvent) => void
}

interface BuildPillProps {
  title: MaybeReactive<string>
  dotClass: () => string
  label: () => string
  onClick: () => void
}

const toolbarRow = (...children: Child[]) =>
  div({ class: 'flex shrink-0 items-center gap-1.5 border-b border-neutral-800 px-2 py-1.5' }, ...children)

const devicePickerButton = ({ title, active, label, onClick }: DevicePickerProps) =>
  button(
    {
      type: 'button',
      class: 'ui-control inline-flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-xs leading-none font-medium text-neutral-100',
      title,
      onClick,
    },
    span({ class: () => ['h-1.5 w-1.5 shrink-0 rounded-full', active() ? 'bg-success-400' : 'bg-neutral-600'] }),
    span({ class: 'min-w-0 flex-1 truncate text-left' }, label),
  )

const buildStatusButton = ({ title, dotClass, label, onClick }: BuildPillProps) =>
  button(
    {
      type: 'button',
      title,
      class: 'ui-control inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs leading-none text-neutral-200',
      onClick,
    },
    span({ class: () => ['h-1.5 w-1.5 shrink-0 rounded-full', dotClass()] }),
    span(label),
  )

export { buildStatusButton, devicePickerButton, toolbarRow, type BuildPillProps, type DevicePickerProps }
