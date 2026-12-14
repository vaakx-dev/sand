import type { HandoffItem } from '@sand/accounts/contract'
import { head } from '@sand/util'
import { handoffText, type Rendered } from './render'

export interface Selected {
  items: Rendered[]
  omitted: string[]
  context: string
}

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

const responseItem = ({ role, text }: HandoffItem) => ({
  type: 'message',
  role,
  content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }],
})

const responseItems = (items: HandoffItem[], context: string) => [responseItem({ role: 'user', text: context }), ...items.map(responseItem)]

const historyCost = (items: HandoffItem[], context: string) => Math.max(bytes(responseItems(items, context)), bytes(handoffText(context, items))) + 256

const itemCost = (item: HandoffItem) => Math.max(bytes(responseItem(item)) + 1, bytes(item.text) + 4)

const fitSummary = (item: Rendered, limit: number): Rendered => {
  if (itemCost(item) <= limit) return item
  const note = (dropped: number) => `\n[… ${dropped} more; history_read item=${item.id}]`
  const overhead = itemCost({ ...item, text: note(item.text.length) })
  const room = limit - overhead
  if (room <= 0) return item
  let chars = Math.min(item.text.length, room)
  while (chars > 0) {
    const candidate = { ...item, text: `${head(item.text, chars)}${note(item.text.length - chars)}` }
    if (itemCost(candidate) <= limit) return candidate
    chars = Math.floor((chars * room) / Math.max(room + 1, itemCost(candidate) - overhead))
  }
  return item
}

export const select = (items: Rendered[], coverage: (selected: number, omitted: number) => string, budget: number): Selected => {
  const chosen = new Map<number, Rendered>()
  const available = budget - historyCost([], coverage(items.length, items.length))
  let remaining = available
  const take = (index: number, item: Rendered) => {
    chosen.set(index, item)
    remaining -= itemCost(item)
  }
  const add = (index: number) => {
    const item = items[index]
    if (!item || chosen.has(index) || itemCost(item) > remaining) return
    take(index, item)
  }
  const summaries = items.flatMap((item, index) => (item.kind === 'summary' ? [{ index, item }] : []))
  const hasOthers = summaries.length < items.length
  const summaryLimit = hasOthers && available > 0 ? Math.floor(available / 2 / Math.max(1, summaries.length)) : Infinity
  for (const { index, item } of summaries) take(index, fitSummary(item, summaryLimit))
  add(items.findLastIndex(item => item.role === 'user'))
  add(items.findLastIndex(item => item.role === 'assistant'))
  add(items.findIndex(item => item.role === 'user'))
  for (let index = items.length - 1; index >= 0; index--) add(index)
  return {
    items: items.flatMap((_, index) => {
      const picked = chosen.get(index)
      return picked ? [picked] : []
    }),
    omitted: items.flatMap((item, index) => (chosen.has(index) ? [] : [item.id])),
    context: coverage(chosen.size, items.length - chosen.size),
  }
}
