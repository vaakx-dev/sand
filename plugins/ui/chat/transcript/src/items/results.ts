import type { Entry, Message, ToolCallBlock, ToolResultBlock } from '@sand/chats/contract'
import type { Owner, ToolStatus, ToolView } from '../contract'

export type Results = Map<string, ToolResultBlock>

export const toolResults = (owner: Owner, path: Entry[]): Results => {
  const found = new Map(owner.tools?.results)
  for (const entry of path) {
    if (entry.type !== 'message') continue
    for (const block of (entry.data as Message).content) if (block.type === 'tool_result') found.set(block.callId, block)
  }
  return found
}

export const toolStatus = (call: ToolCallBlock, owner: Owner, results: Results): ToolStatus => {
  const result = results.get(call.id)
  if (result) return result.isError ? 'failed' : 'done'
  return owner.tools?.running.has(call.id) ? 'running' : 'pending'
}

export const resultText = (result?: ToolResultBlock) =>
  (result?.content ?? [])
    .map(block => (block.type === 'text' ? block.text : `[${block.type}${block.name ? `: ${block.name}` : ''}]`))
    .join('\n')
    .trim()

const PREVIEW_CHARS = 4096

const previewFields = (json: string) => {
  const fields: Record<string, string> = {}
  for (const [, key, value] of json.matchAll(/"(\w+)"\s*:\s*"((?:[^"\\]|\\.)*)/g)) fields[key!] = value!.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1')
  return fields
}

const partialInput = (json: string): unknown => {
  if (!json.trimEnd().endsWith('}')) return previewFields(json)
  try {
    return JSON.parse(json)
  } catch {
    return previewFields(json)
  }
}

const fullInputs = new WeakMap<ToolCallBlock, string>()

export const liveCall = ({ id, name, input }: { id: string; name: string; input: string }): ToolCallBlock => {
  let preview: unknown
  const call: ToolCallBlock = {
    type: 'tool_call', id, name,
    get input() {
      return preview ??= partialInput(input.slice(0, PREVIEW_CHARS))
    },
  }
  if (input.length > PREVIEW_CHARS) fullInputs.set(call, input)
  return call
}

export const expandedTool = (tool: ToolView): ToolView => {
  const json = fullInputs.get(tool.call)
  if (!json) return tool
  return { ...tool, call: { ...tool.call, input: partialInput(json) } }
}

export const field = (input: unknown, key: string) => {
  const value = (input as Record<string, unknown> | null | undefined)?.[key]
  return value === undefined ? '' : String(value)
}
