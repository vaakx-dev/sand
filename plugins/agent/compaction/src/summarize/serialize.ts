import { type Block, type DocumentBlock, fileText, jsonPreview, type Message, type ToolResultContent, unavailableText } from '@sand/chats/contract'
import type { Media } from '@sand/media/contract'
import { head } from '@sand/util'

const textLimit = 16_000
const resultLimit = 2_000
const inputLimit = 800

const clip = (text: string, limit: number) =>
  text.length <= limit ? text : `${head(text, limit)}\n[… ${text.length - limit} more characters]`

const documentText = async (block: DocumentBlock, media: Media) => {
  if (block.mediaType !== 'text/plain') return `[pdf${block.name ? ` ${block.name}` : ''}]`
  const data = media.dataAsync ? await media.dataAsync(block) : media.data(block)
  return data ?? unavailableText(block)
}

const contentText = async (content: ToolResultContent[], media: Media) =>
  (await Promise.all(content.map(block => {
      if (block.type === 'text') return block.text
      if (block.type === 'image') return '[image]'
      if (block.type === 'tool_reference') return `[tool ${block.name}]`
      if (block.type === 'file') return fileText(block)
      return documentText(block, media)
    })))
    .join('\n')

const line = (speaker: string, text: string, limit: number) => (text.trim() ? [`[${speaker}]: ${clip(text.trim(), limit)}`] : [])

const blockLines = async (role: Message['role'], block: Block, media: Media): Promise<string[]> => {
  const speaker = role === 'user' ? 'User' : 'Assistant'
  switch (block.type) {
    case 'text':
      return line(speaker, block.text, textLimit)
    case 'image':
    case 'document':
    case 'file':
      return line(speaker, await contentText([block], media), textLimit)
    case 'thinking':
      return line('Assistant thinking', block.thinking, resultLimit)
    case 'redacted_thinking':
    case 'context':
      return []
    case 'tool_call':
      return [`[Tool call]: ${block.name}(${jsonPreview(block.input ?? null, inputLimit).text})`]
    case 'tool_result':
      return line(block.isError ? 'Tool error' : 'Tool result', await contentText(block.content, media) || '(empty)', resultLimit)
  }
}

export const serialize = (media: Media) => async (message: Message) => {
  const parts: string[] = []
  for (const block of message.content) parts.push(...await blockLines(message.role, block, media))
  return parts.join('\n\n')
}
