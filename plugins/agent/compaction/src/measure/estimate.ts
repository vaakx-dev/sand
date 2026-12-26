import { type LLMRequest, loadedTools, type ToolSpec } from '@sand/accounts/contract'
import { type Block, fileText, type Message, type ToolReferenceBlock } from '@sand/chats/contract'

const imageChars = 1600 * 4
const calls = new WeakMap<Block, number>()
const schemas = new WeakMap<ToolSpec['inputSchema'], { name: string; description: string; chars: number }>()

export const charsOf = (block: Block | ToolReferenceBlock): number => {
  switch (block.type) {
    case 'text':
      return block.text.length
    case 'tool_reference':
      return block.name.length
    case 'thinking':
      return block.thinking.length
    case 'redacted_thinking':
      return block.data.length
    case 'tool_call': {
      const cached = calls.get(block)
      if (cached !== undefined) return cached
      const size = block.name.length + JSON.stringify(block.input ?? null).length
      calls.set(block, size)
      return size
    }
    case 'tool_result':
      return block.content.reduce((sum, inner) => sum + charsOf(inner), 0)
    case 'image':
      return imageChars
    case 'document':
      return block.mediaType === 'application/pdf' ? Math.ceil(block.size / 50) : block.size
    case 'file':
      return fileText(block).length
    case 'context':
      return 0
  }
}

export const messageTokens = (message: Message) => Math.ceil(message.content.reduce((sum, block) => sum + charsOf(block), 0) / 4)

export const messagesTokens = (messages: Message[]) => messages.reduce((sum, message) => sum + messageTokens(message), 0)

const toolChars = ({ name, description, inputSchema }: ToolSpec) => {
  const cached = schemas.get(inputSchema)
  if (cached?.name === name && cached.description === description) return cached.chars
  const chars = JSON.stringify({ name, description, inputSchema }).length
  schemas.set(inputSchema, { name, description, chars })
  return chars
}

export const toolsChars = (tools: ToolSpec[]) => {
  const loaded = loadedTools(tools)
  return loaded.reduce((chars, tool) => chars + toolChars(tool), 2 + Math.max(0, loaded.length - 1))
}

export const requestTokens = (request: LLMRequest) => Math.ceil((request.system.length + toolsChars(request.tools)) / 4) + messagesTokens(request.messages)
