import { schema } from '@sand/host-hub/contract'
import { charStart, head, timestamp } from '@sand/util'
import type { z } from 'zod'
import { type Entry, isHumanOrigin } from './entry'
import type { Block, Message } from './message'
import { textOf } from './prompt/text'
import { hasToolResult } from './prompt/tools'
import { saidText } from './prompt/user'

export const historyViews = ['messages', 'activity', 'requests'] as const

const mostItems = 200
const defaultLimit = 50
const callLimit = 500
const resultLimit = 2_000
const itemChars = 8_000

export const historyReading = schema(z => z.object({
  query: z.string().min(1).optional().describe('Only items whose text holds this, ignoring case'),
  view: z.enum(historyViews).optional().describe('messages (default): includes notifications; activity: adds tool calls and results; requests: human prompts only, without notifications, agent relays or tool results'),
  after: z.number().int().min(0).optional().describe('Return the items after this seq, oldest first'),
  before: z.number().int().min(1).optional().describe('Return the items before this seq; without after, the newest of them'),
  limit: z.number().int().min(1).max(mostItems).optional().describe(`At most this many items (default ${defaultLimit}, max ${mostItems})`),
}))

export type HistoryReading = z.infer<ReturnType<typeof historyReading>>

export const historyItem = schema(z => z.object({
  item: z.string().min(1).optional().describe('Read one item in full instead of a page: its seq, or an item id from a [Historical …] header'),
  offset: z.number().int().min(0).optional().describe('Where to go on reading the item: the nextOffset it returned'),
}))

export interface HistoryItem {
  seq: number
  at: string
  role: Message['role']
  text: string
}

export interface HistoryPage {
  items: HistoryItem[]
  more: boolean
}

export interface HistoryItemPage {
  seq: number
  at: string
  role: Message['role']
  text: string
  nextOffset?: number
}

export type HistoryEntry = Pick<Entry, 'id' | 'seq' | 'at' | 'type' | 'data' | 'turn' | 'promptOrigin'>

type Said = HistoryEntry & { data: Message }

type Names = Map<string, string>

type Cut = (text: string, limit: number) => string

type Read = (message: Message) => string

const whole: Cut = text => text

const shortened: Cut = (text, limit) => (text.length > limit ? `${head(text, limit)}… ${text.length - limit} more characters` : text)

const isSaid = (entry: HistoryEntry): entry is Said => entry.type === 'message'

const namesOf = (said: Said[]): Names =>
  new Map(said.flatMap(({ data }) => data.content.flatMap(block => (block.type === 'tool_call' ? [[block.id, block.name] as const] : []))))

const valueText = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value))

const inputText = (input: unknown) => {
  if (typeof input !== 'object' || input === null) return ` ${valueText(input)}`
  const fields = Object.entries(input)
  const [only] = fields
  if (fields.length === 1 && typeof only?.[1] === 'string') return ` ${only[1]}`
  return fields.map(([key, value]) => `\n${key}: ${valueText(value)}`).join('')
}

const blockText = (names: Names, cut: Cut) => (block: Block) => {
  switch (block.type) {
    case 'text':
      return block.text
    case 'tool_call':
      return cut(`[${block.name}]${inputText(block.input)}`, callLimit)
    case 'tool_result':
      return `[${names.get(block.callId) ?? 'tool'} result${block.isError ? ', error' : ''}] ${cut(textOf(block.content), resultLimit)}`
    default:
      return ''
  }
}

const blocksText = (blocks: Block[], names: Names, cut: Cut) => blocks.map(blockText(names, cut)).filter(Boolean).join('\n')

function reader(view: HistoryReading['view'], names: Names, cut: Cut): Read {
  if (view === 'activity') return message => blocksText(message.content, names, cut)
  if (view === 'requests') return saidText
  return message => textOf(message.content)
}

const holding = (read: Read, query: string) => {
  const needle = query.toLowerCase()
  return ({ data }: Said) => read(data).toLowerCase().includes(needle)
}

const itemOf =
  (read: Read) =>
  ({ seq, at, data }: Said): HistoryItem[] => {
    const text = read(data).trim()
    return text ? [{ seq, at: timestamp(at), role: data.role, text }] : []
  }

const isRequest = ({ data, promptOrigin }: Said) => data.role === 'user' && isHumanOrigin(promptOrigin) && !hasToolResult(data)

const direction = ({ after }: HistoryReading) => (after === undefined ? 'older' : 'newer')

export const readHistory = (entries: HistoryEntry[], reading: HistoryReading): HistoryPage => {
  const { query, view, after = 0, before = Infinity, limit = defaultLimit } = reading
  const said = entries.filter(isSaid)
  const names = view === 'activity' ? namesOf(said) : new Map<string, string>()
  const inRange = said.filter(entry => entry.seq > after && entry.seq < before && (view !== 'requests' || isRequest(entry)))
  const matching = query ? inRange.filter(holding(reader(view, names, whole), query)) : inRange
  const found = matching.flatMap(itemOf(reader(view, names, shortened)))
  const items = direction(reading) === 'older' ? found.slice(-limit) : found.slice(0, limit)
  return { items, more: found.length > items.length }
}

const blocksOf = (said: Said[], entry: Said, call: string | undefined) =>
  call
    ? said.flatMap(({ data }) => data.content.filter(block => (block.type === 'tool_call' && block.id === call) || (block.type === 'tool_result' && block.callId === call)))
    : entry.data.content

export const readItem = (entries: HistoryEntry[], item: string, offset = 0): HistoryItemPage => {
  const said = entries.filter(isSaid)
  const [id = '', call] = item.split('#')
  const entry = said.find(found => (/^\d+$/.test(id) ? found.seq === Number(id) : found.id === id))
  const text = entry ? blocksText(blocksOf(said, entry, call), namesOf(said), whole) : ''
  if (!entry || !text) throw new Error(`No item ${item}`)
  const end = charStart(text, offset + itemChars)
  return { seq: entry.seq, at: timestamp(entry.at), role: entry.data.role, text: text.slice(charStart(text, offset), end), ...(end < text.length && { nextOffset: end }) }
}

const header = ({ seq, role, at }: Pick<HistoryItem, 'seq' | 'role' | 'at'>) => `#${seq} ${role} ${at}`

const moreNote = (items: HistoryItem[], reading: HistoryReading) =>
  direction(reading) === 'older' ? `More older items: before=${items[0]?.seq}` : `More newer items: after=${items.at(-1)?.seq}`

export const historyText = ({ items, more }: HistoryPage, reading: HistoryReading) => {
  if (!items.length) return 'No items'
  const shown = items.map(item => `${header(item)}\n${item.text}`)
  return [...shown, ...(more ? [moreNote(items, reading)] : [])].join('\n\n')
}

export const itemText = (page: HistoryItemPage) => {
  const paging = page.nextOffset === undefined ? '' : ` (cut; read on with offset=${page.nextOffset})`
  return `${header(page)}${paging}\n${page.text}`
}
