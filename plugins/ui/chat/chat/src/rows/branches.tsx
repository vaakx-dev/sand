import type { IconName } from '@sand/ui-kit/contract'
import { When, slot } from '@sand/web-client/web/contract'
import { effect } from '@sand/reactive'
import type { ChatContext } from '../context'
import type { ThreadView } from '../view'

export const branchSwitch = (ctx: ChatContext, view: ThreadView, entry: string) => {
  const { icon, iconButton } = ctx.kit
  const { branches } = view
  effect(() => branches.want())
  const all = () => branches.of(entry)
  const index = () => all().findIndex(branch => branch.entry === entry)
  const at = (step: number) => all()[index() + step]

  const arrow = (step: number, glyph: IconName, title: string) =>
    iconButton(
      {
        size: 'sm',
        class: 'touch:h-8 touch:w-8',
        title,
        'aria-label': title,
        disabled: () => branches.running.get() || !at(step),
        onClick: () => {
          const branch = at(step)
          if (branch) void ctx.threads.checkout(view.id, branch.leaf)
        },
      },
      icon(glyph, 'sm'),
    )

  return (
    <When source={() => all().length > 1}>
      {() => (
        <div className="ui-metric -mr-1 flex items-center">
          {slot(arrow(-1, 'left', 'Previous version'))}
          {slot(ctx.kit.metaLine(() => `${index() + 1}/${all().length}`))}
          {slot(arrow(1, 'right', 'Next version'))}
        </div>
      )}
    </When>
  )
}
