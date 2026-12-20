import type { CallToolResult, ContentBlock } from '@modelcontextprotocol/client'
import { jsonPreview, type ToolResultContent } from '@sand/chats/contract'
import type { Media } from '@sand/media/contract'
import type { ToolOutput } from '@sand/tools/contract'

const MAX_TEXT_CHARS = 20_000

const imageTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

const text = (value: string): ToolResultContent => ({ type: 'text', text: value })

const blockOf = async (media: Media, block: ContentBlock): Promise<ToolResultContent> => {
  switch (block.type) {
    case 'text':
      return text(block.text)
    case 'image': {
      if (!imageTypes.has(block.mimeType)) return text(`[${block.mimeType} image not shown]`)
      const bytes = Buffer.from(block.data, 'base64')
      const stored = media.putAsync ? await media.putAsync(bytes, block.mimeType) : media.put(bytes, block.mimeType)
      return { type: 'image', ...stored }
    }
    case 'audio':
      return text(`[${block.mimeType} audio not shown]`)
    case 'resource_link':
      return text(`${block.name}: ${block.uri}`)
    case 'resource':
      return text('text' in block.resource ? block.resource.text : `[${block.resource.mimeType ?? 'binary'} resource ${block.resource.uri} not shown]`)
  }
}

export const outputOf = async (media: Media, result: CallToolResult): Promise<ToolOutput> => {
  const blocks: ToolResultContent[] = []
  let length = 0
  let hasText = false
  let first = ''
  let last = ''
  const half = MAX_TEXT_CHARS / 2
  for (const block of result.content) {
    const item = await blockOf(media, block)
    if (item.type !== 'text') {
      blocks.push(item)
      continue
    }
    const separator = hasText ? '\n' : ''
    hasText = true
    length += separator.length + item.text.length
    if (first.length < half) first = (first + separator + item.text.slice(0, half)).slice(0, half)
    last = (last + separator + item.text.slice(-half)).slice(-half)
    if (length <= MAX_TEXT_CHARS) blocks.push(item)
  }
  if (length > MAX_TEXT_CHARS) {
    const summary = first + `\n… ${length - MAX_TEXT_CHARS} characters omitted; ask the tool for less …\n` + last
    if (result.isError) throw new Error(summary)
    return [text(summary), ...blocks.filter(block => block.type !== 'text')]
  }
  if (result.isError) throw new Error(blocks.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n') || 'The MCP server reported an error without a message')
  if (blocks.length) return blocks
  if (result.structuredContent === undefined) return ''
  const preview = jsonPreview(result.structuredContent, MAX_TEXT_CHARS)
  return preview.truncated ? preview.text + '\n… ask the tool for less …' : preview.text
}
