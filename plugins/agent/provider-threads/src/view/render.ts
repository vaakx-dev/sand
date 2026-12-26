import type { Block, Entry, Message } from '@sand/chats/contract'
import { modelSource } from '@sand/model/contract'
import type { Basis } from './basis'
import type { Path } from './path'
import type { Producers } from './producers'

export interface View {
  messages: Message[]
  delta: Message[]
}

export interface Viewer {
  source: string
  made: Producers
  handoff(id: string): string | undefined
}

const reasoning = new Set<Block['type']>(['thinking', 'redacted_thinking'])

export const renderView = ({ segments, from }: Basis, path: Path, { source, made, handoff }: Viewer): View => {
  const own = (entry: Entry, message: Message): Message | undefined => {
    if (message.role !== 'assistant' || !message.content.some(block => reasoning.has(block.type))) return message
    const producer = made.get(entry.id)
    if (!producer || modelSource(producer) === source) return message
    const content = message.content.filter(block => !reasoning.has(block.type))
    return content.length ? { ...message, content } : undefined
  }

  const messageOf = (entry: Entry) => {
    const message = path.views.get(entry.type)?.message(entry, path.entries)
    return message && own(entry, message)
  }

  const messages: Message[] = []
  const delta: Message[] = []
  let merged: Message | undefined
  function append(message: Message) {
    const last = messages.at(-1)
    if (message.role !== 'user' || last?.role !== 'user') {
      messages.push(message)
      return
    }
    if (last !== merged) {
      merged = { role: 'user', content: [...last.content] }
      messages[messages.length - 1] = merged
    }
    for (const block of message.content) merged.content.push(block)
  }

  function range(start: number, end: number, fresh: boolean) {
    for (let at = start; at < end; at++) {
      const entry = path.entries[at]!
      const view = path.views.get(entry.type)
      if (!view || view.resets) continue
      const raw = view.message(entry, path.entries)
      const message = raw && own(entry, raw)
      if (!message) continue
      if (fresh) delta.push(message)
      append(message)
    }
  }

  for (const part of segments) {
    if ('entries' in part) {
      range(path.index.get(part.entries[0])!, path.index.get(part.entries[1])! + 1, false)
      continue
    }
    if ('handoff' in part) {
      const text = handoff(part.handoff)
      if (text) append({ role: 'user', content: [{ type: 'text', text }] })
      continue
    }
    const message = messageOf(path.entries[path.index.get(part.summary)!]!)
    if (message) append(message)
  }
  range(from, path.entries.length, true)
  return { messages, delta }
}
