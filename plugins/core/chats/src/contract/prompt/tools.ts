import type { Entry, Message, ToolCallBlock } from '..'
import { CallBatch } from './calls'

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

export const turnCalls = (entries: Entry[]) => {
  const answered = answeredIds(entries)
  const batch = new CallBatch()
  const open: OpenCall[] = []
  for (const entry of entries) {
    for (const call of blocksOf(entry)) {
      if (call.type !== 'tool_call' || !batch.add(call) || answered.has(call.id)) continue
      open.push({ call, at: entry.at })
    }
  }
  return { batch, open: open.filter(({ call }) => !batch.conflicts.has(call.id)) }
}

export const openCalls = (entries: Entry[]) => turnCalls(entries).open
