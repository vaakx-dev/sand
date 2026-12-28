import type { HandoffItem } from '@sand/accounts/contract'
import { elide, head } from '@sand/util'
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

function fitText(item: Rendered, limit: number): Rendered | undefined {
  if (limit <= 0) return undefined
  if (itemCost(item) <= limit) return item
  const advice = `history_read item=${item.id}`
  const split = item.kind === 'prompt' ? item.text.indexOf('\n') + 1 : 0
  const header = item.text.slice(0, split)
  const body = item.text.slice(split)
  function clip(chars: number) {
    if (item.kind === 'prompt') return header + elide(body, chars, advice)
    return `${head(body, chars)}\n[… ${body.length - chars} more; ${advice}]`
  }
  const overhead = itemCost({ ...item, text: clip(0) })
  const room = limit - overhead
  let chars = Math.min(body.length, room)
  while (chars > 0) {
    const candidate = { ...item, text: clip(chars) }
    const cost = itemCost(candidate)
    if (cost <= limit) return candidate
    chars = Math.floor((chars * room) / Math.max(room + 1, cost - overhead))
  }
  return undefined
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
  for (const { index, item } of summaries) take(index, fitText(item, summaryLimit) ?? item)
  const latest = items.findLastIndex(item => item.kind === 'prompt')
  add(latest)
  add(items.findLastIndex(item => item.role === 'assistant'))
  add(items.findIndex(item => item.role === 'user'))
  for (let index = items.length - 1; index >= 0; index--) add(index)
  if (latest >= 0 && !chosen.has(latest)) {
    const excerpt = fitText(items[latest]!, remaining)
    if (excerpt) take(latest, excerpt)
  }
  return {
    items: items.flatMap((_, index) => {
      const picked = chosen.get(index)
      return picked ? [picked] : []
    }),
    omitted: items.flatMap((item, index) => (chosen.has(index) ? [] : [item.id])),
    context: coverage(chosen.size, items.length - chosen.size),
  }
}
