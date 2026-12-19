import { type Entry, type Message, plainText, saidText, textOf, typedByPerson } from '@sand/chats/contract'
import { oneLine } from '@sand/util'
import type { LastLine } from './contract'

const MAX_LINE_LENGTH = 200

function isVisibleMessage(message: Message): boolean {
  return message.role === 'assistant' || typedByPerson(message)
}

function lineOf({ id, data, at }: Pick<Entry, 'id' | 'data' | 'at'>): LastLine | undefined {
  const message = data as Message
  if (!isVisibleMessage(message)) return undefined
  const said = message.role === 'user' ? saidText(message) : textOf(message.content, '\n')
  const text = oneLine(plainText(said), MAX_LINE_LENGTH)
  return text ? { entry: id, role: message.role, text, at } : undefined
}

function lastLine(entries: Entry[]): LastLine | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!
    if (entry.type !== 'message') continue
    const line = lineOf(entry)
    if (line) return line
  }
  return undefined
}

export { lastLine, lineOf }
