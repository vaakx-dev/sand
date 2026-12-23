import type { Item, PendingRow, Row } from '../contract'
import { noticeRow } from './notes'
import { textRow, thinkingRow } from './prose'
import { actionRow, row, type RowContext } from './row'
import { toolsRow } from './tools'
import { userMessage, userRow } from './user'

const customRow = (item: Extract<Item, { kind: 'custom' }>, context: RowContext, pending?: PendingRow): Row[] => {
  const render = context.registry.entryRenderer(item.entry.type)
  if (!render) return []
  return [row(`custom:${item.key}`, item, () => {
    const content = render(item.entry, context.conversation) ?? <div />
    if (!pending) return content
    const spec = () => ({ title: 'Message', actions: pending.actions })
    return (
      <div className="group mb-2">
        <div className="flex items-start gap-1">
          <div className="min-w-0 flex-1">{content}</div>
          {pending.actions.length > 0 && actionRow({ shownOnTouch: () => true, space: 'freed', class: 'mt-2' }, context.menu.button(spec, { size: 'sm' }))}
        </div>
        {pending.note?.()}
      </div>
    )
  })]
}

export const itemRows = (item: Item, context: RowContext, pending?: PendingRow): Row[] => {
  switch (item.kind) {
    case 'user':
      return [pending ? userMessage(item, context, () => pending.actions, pending.note) : userRow(item, context)]
    case 'text':
      return [textRow(item, context)]
    case 'thinking':
      return [thinkingRow(item, context)]
    case 'tools':
      return [toolsRow(item, context)]
    case 'notice':
      return [noticeRow(item, context)]
    case 'custom':
      return customRow(item, context, pending)
    case 'live':
      return []
  }
}
