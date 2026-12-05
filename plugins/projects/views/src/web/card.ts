import type { ContextMenu, Kit, MenuSpec } from '@sand/ui-kit/contract'
import { div, p, type Child, type Props } from '@vaakx-dev/vrui'

const card = (props: Props<HTMLDivElement>, ...children: Child[]) =>
  div({ ...props, class: ['flex min-w-0 flex-col gap-2 rounded-lg bg-neutral-800/60 px-4 py-3', props.class] }, ...children)

const cardNote = (text: string) => p({ class: 'text-sm text-neutral-400 wrap-anywhere' }, text)

const moreButton = (kit: Kit, menu: ContextMenu, spec: () => MenuSpec) =>
  kit.iconButton(
    { size: 'sm', title: 'More', 'aria-haspopup': 'menu', ...menu.target(spec, event => menu.openBelow(event, spec)) },
    kit.icon('more', 'sm'),
  )

export { card, cardNote, moreButton }
