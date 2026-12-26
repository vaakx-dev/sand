import { head, isRecord } from '@sand/util'
import type { Entry } from './entry'
import type { Block, Message, RedactedThinkingBlock, ThinkingBlock, ToolCallBlock, ToolResultBlock, ToolResultContent } from './message'
import { jsonPreview } from './preview'
import { isPrompt } from './prompt/tools'

const SLIM_THINKING_LIMIT = 120
const SLIM_RESULT_LIMIT = 120
const SLIM_RESULT_ITEMS = 8
const SLIM_INPUT_LIMIT = 240
const SLIM_FIELD_LIMIT = 160

const SUMMARY_KEYS = new Set(['command', 'action', 'path', 'label', 'title', 'pattern', 'query', 'url', 'name', 'file'])

function isMessage(entry: Entry): entry is Entry & { data: Message } {
  return entry.type === 'message' && isRecord(entry.data) && Array.isArray(entry.data.content)
}

function slimEditPaths(edits: unknown[]): Record<string, unknown>[] {
  return edits.slice(0, 8).flatMap(item => (isRecord(item) && typeof item.path === 'string' ? [{ path: head(item.path, SLIM_FIELD_LIMIT) }] : []))
}

function slimInput(input: unknown): { value: unknown; changed: boolean } {
  if (typeof input === 'string') {
    if (input.length <= SLIM_INPUT_LIMIT) return { value: input, changed: false }
    return { value: head(input, SLIM_FIELD_LIMIT), changed: true }
  }
  if (input === null || typeof input !== 'object') return { value: input, changed: false }
  if (!jsonPreview(input, SLIM_INPUT_LIMIT).truncated) return { value: input, changed: false }
  if (!isRecord(input)) return { value: [], changed: true }
  const kept: Record<string, unknown> = {}
  let remaining = 8
  for (const key in input) {
    if (!remaining--) break
    if (key.length > SLIM_FIELD_LIMIT || !Object.hasOwn(input, key)) continue
    const value = input[key]
    if (key === 'edits' && Array.isArray(value)) {
      const paths = slimEditPaths(value)
      if (paths.length) kept.edits = paths
      continue
    }
    if (typeof value === 'string') {
      if (SUMMARY_KEYS.has(key) || value.length <= SLIM_FIELD_LIMIT) kept[key] = head(value, SLIM_FIELD_LIMIT)
      continue
    }
    if (typeof value === 'number' || typeof value === 'boolean') kept[key] = value
  }
  return { value: kept, changed: true }
}

function slimThinking(block: ThinkingBlock): { block: ThinkingBlock; changed: boolean } {
  if (typeof block.thinking !== 'string') return { block, changed: false }
  const needsTrim = block.thinking.length > SLIM_THINKING_LIMIT
  const hasSignature = block.signature !== undefined
  if (!needsTrim && !hasSignature) return { block, changed: false }
  return {
    block: { type: 'thinking', thinking: needsTrim ? head(block.thinking, SLIM_THINKING_LIMIT) : block.thinking },
    changed: true,
  }
}

function slimRedacted(block: RedactedThinkingBlock): { block: RedactedThinkingBlock; changed: boolean } {
  if (typeof block.data !== 'string' || !block.data.length) return { block, changed: false }
  return { block: { type: 'redacted_thinking', data: '' }, changed: true }
}

function slimToolCall(block: ToolCallBlock): { block: ToolCallBlock; changed: boolean } {
  const input = slimInput(block.input)
  const hasMalformed = typeof block.malformed === 'string' && block.malformed.length > SLIM_FIELD_LIMIT
  if (!input.changed && !hasMalformed) return { block, changed: false }
  return {
    block: {
      ...block,
      input: input.value,
      ...(hasMalformed && { malformed: head(block.malformed!, SLIM_FIELD_LIMIT) }),
    },
    changed: true,
  }
}

function slimResultItem(item: ToolResultContent): { item: ToolResultContent; changed: boolean } {
  if (!isRecord(item) || item.type !== 'text' || typeof item.text !== 'string' || item.text.length <= SLIM_RESULT_LIMIT) return { item, changed: false }
  return { item: { ...item, text: head(item.text, SLIM_RESULT_LIMIT) }, changed: true }
}

function slimToolResult(block: ToolResultBlock): { block: ToolResultBlock; changed: boolean } {
  if (!Array.isArray(block.content)) return { block, changed: false }
  let changed = block.content.length > SLIM_RESULT_ITEMS
  const items = changed ? block.content.slice(0, SLIM_RESULT_ITEMS) : block.content
  const content = items.map(item => {
    const next = slimResultItem(item)
    if (next.changed) changed = true
    return next.item
  })
  return changed ? { block: { ...block, content }, changed: true } : { block, changed: false }
}

function slimBlock(block: Block): { block: Block; changed: boolean } {
  if (!isRecord(block)) return { block, changed: false }
  switch (block.type) {
    case 'thinking':
      return slimThinking(block)
    case 'redacted_thinking':
      return slimRedacted(block)
    case 'tool_call':
      return slimToolCall(block)
    case 'tool_result':
      return slimToolResult(block)
    default:
      return { block, changed: false }
  }
}

function slimEntry(entry: Entry): Entry {
  if (entry.type === 'script' && isRecord(entry.data) && Array.isArray(entry.data.calls)) {
    const { id, thread, title, status, started, ended, calls } = entry.data
    const label = typeof title === 'string' ? head(title, SLIM_FIELD_LIMIT) : ''
    const preview = calls.slice(0, 16).flatMap(item => {
      if (!isRecord(item) || !isRecord(item.call)) return []
      const { id, name, input } = item.call
      return [{ call: { type: 'tool_call', id, name, input: slimInput(input).value } }]
    })
    const data = { id, thread, title: label, status, started, ended, code: '', calls: preview, callCount: calls.length }
    return { ...entry, data, slim: true }
  }
  if (!isMessage(entry) || isPrompt(entry)) return entry
  let changed = false
  const content = entry.data.content.map(block => {
    const next = slimBlock(block)
    if (next.changed) changed = true
    return next.block
  })
  if (!changed) return entry
  return { ...entry, data: { ...entry.data, content }, slim: true }
}

function slimTail(entries: Entry[]): Entry[] {
  const lastPrompt = entries.findLastIndex(isPrompt)
  if (lastPrompt <= 0) return entries
  return entries.map((entry, index) => (index < lastPrompt ? slimEntry(entry) : entry))
}

function isSlim(entry: Entry): boolean {
  return Boolean(entry.slim)
}

export { isSlim, slimEntry, slimTail }
