import type { Entry, Message } from '@sand/chats/contract'
import { freshEntry } from '@sand/engine/contract'
import type { CompactionRecord } from '../contract'

export interface View {
  record?: CompactionRecord
  entries: Entry[]
}

const messageEntries = (entries: Entry[]) => entries.filter(entry => entry.type === 'message')

export const messageOf = (entry: Entry) => entry.data as Message

export const isPrompt = (message: Message) => message.role === 'user' && !message.content.some(block => block.type === 'tool_result')

const BOUNDARIES = new Set(['compaction', freshEntry])

export const view = (path: Entry[]): View => {
  const index = path.findLastIndex(entry => BOUNDARIES.has(entry.type))
  if (index === -1) return { entries: messageEntries(path) }
  if (path[index]!.type === freshEntry) return { entries: messageEntries(path.slice(index + 1)) }
  const record = path[index]!.data as CompactionRecord
  const start = record.keep ? path.findIndex(entry => entry.id === record.keep) : -1
  const kept = start === -1 ? [] : path.slice(start, index)
  return { record, entries: messageEntries([...kept, ...path.slice(index + 1)]) }
}
