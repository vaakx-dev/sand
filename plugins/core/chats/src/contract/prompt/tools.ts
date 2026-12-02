import type { Entry, Message, ToolCallBlock } from '..'

export const hasToolResult = (message: Message) => message.content.some(block => block.type === 'tool_result')

export const isPrompt = (entry: Entry) => {
  if (entry.type !== 'message') return false
  const message = entry.data as Message
  return message.role === 'user' && !hasToolResult(message)
}

export interface OpenCall {
  call: ToolCallBlock
  at: number
}

const blocksOf = (entry: Entry) => (entry.type === 'message' ? (entry.data as Message).content : [])

const answeredIds = (entries: Entry[]) =>
  new Set(entries.flatMap(entry => blocksOf(entry).flatMap(block => (block.type === 'tool_result' ? [block.callId] : []))))

export const openCalls = (entries: Entry[]): OpenCall[] => {
  const answered = answeredIds(entries)
  return entries.flatMap(entry => blocksOf(entry).flatMap(block => (block.type === 'tool_call' && !answered.has(block.id) ? [{ call: block, at: entry.at }] : [])))
}
