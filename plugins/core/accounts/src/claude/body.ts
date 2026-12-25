import { type Block, type ContextBlock, fileText, type MediaBlock, type Message, type ToolReferenceBlock, type ToolResultContent, unavailableText } from '@sand/chats/contract'
import type { Media } from '@sand/media/contract'
import { type Effort, type LLMRequest, loadedTools, type ToolSpec } from '../contract'
import { wireArguments, wireText } from '../contract/payload'
import { withoutReferences } from '../http/deferred'
import { pair } from '../http/pair'
import { isReasoning } from '../reasoning'

export interface ClaudeSettings {
  model: string
  maxTokens: number
  efforts: Effort[]
  fast: boolean
}

const cacheable = new Set<unknown>(['text', 'image', 'document', 'tool_use', 'tool_result'])

const toolId = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, '_')

const mediaBlock = (value: MediaBlock, data: string) => {
  if (value.type === 'image') return { type: 'image', source: { type: 'base64', media_type: value.mediaType, data } }
  return {
    type: 'document',
    source: value.mediaType === 'application/pdf' ? { type: 'base64', media_type: 'application/pdf', data } : { type: 'text', media_type: 'text/plain', data: wireText(data) },
    ...(value.name && { title: value.name }),
  }
}

type SentBlock = Exclude<Block, ContextBlock>

const isSent = (block: Block): block is SentBlock => block.type !== 'context'

const blockWith = (media: Media) => {
  const stored = (value: MediaBlock) => {
    const data = media.data(value)
    return data === undefined ? { type: 'text', text: wireText(unavailableText(value)) } : mediaBlock(value, data)
  }
  const block = (value: SentBlock | ToolReferenceBlock): Record<string, unknown> => {
    switch (value.type) {
      case 'text':
        return { type: 'text', text: wireText(value.text) }
      case 'image':
      case 'document':
        return stored(value)
      case 'file':
        return { type: 'text', text: wireText(fileText(value)) }
      case 'thinking':
        return { type: 'thinking', thinking: value.thinking, signature: value.signature }
      case 'redacted_thinking':
        return { type: 'redacted_thinking', data: value.data }
      case 'tool_call':
        return { type: 'tool_use', id: toolId(value.id), name: value.name, input: wireArguments(value.input).input }
      case 'tool_result':
        return { type: 'tool_result', tool_use_id: toolId(value.callId), content: value.content.map(block), is_error: value.isError }
      case 'tool_reference':
        return { type: 'tool_reference', tool_name: value.name }
    }
  }
  return block
}

const signedByClaude = (block: Block) => block.type !== 'thinking' || (!!block.signature && !isReasoning(block.signature))

const withoutForeignThinking = (messages: Message[]): Message[] =>
  messages.flatMap(message => {
    const content = message.content.filter(signedByClaude)
    return content.length ? [{ ...message, content }] : []
  })

const keepReferences = (deferred: Set<string>) => (content: ToolResultContent[]) => {
  const kept = content.filter(item => item.type === 'tool_reference' && deferred.has(item.name))
  return kept.length ? kept : withoutReferences(content)
}

const withReferences = (messages: Message[], refer: (content: ToolResultContent[]) => ToolResultContent[]): Message[] =>
  messages.map(message => ({
    ...message,
    content: message.content.map(item => (item.type === 'tool_result' ? { ...item, content: refer(item.content) } : item)),
  }))

const toolOf = (tool: ToolSpec, deferLoading: boolean) => ({
  name: tool.name,
  description: tool.description,
  input_schema: tool.inputSchema,
  ...(deferLoading && { defer_loading: true }),
})

const toolsFor = (request: LLMRequest, searches: boolean) => {
  if (!searches) return { tools: loadedTools(request.tools).map(tool => toolOf(tool, false)), refer: withoutReferences }
  const deferred = new Set(request.tools.flatMap(tool => (tool.deferred ? [tool.name] : [])))
  return { tools: request.tools.map(tool => toolOf(tool, deferred.has(tool.name))), refer: keepReferences(deferred) }
}

export const claudeBody = (request: LLMRequest, settings: ClaudeSettings, searches: boolean, media: Media) => {
  const { efforts, fast } = settings
  const { tools, refer } = toolsFor(request, searches)
  const block = blockWith(media)
  const messages = pair(withReferences(withoutForeignThinking(request.messages), refer)).map(message => ({ role: message.role, content: message.content.filter(isSent).map(block) }))
  const last = messages.at(-1)?.content.at(-1)
  if (last && cacheable.has(last.type)) last.cache_control = { type: 'ephemeral' }
  const effort = request.effort && efforts.includes(request.effort) ? request.effort : undefined
  return {
    model: settings.model,
    max_tokens: settings.maxTokens,
    stream: true,
    system: [{ type: 'text', text: wireText(request.system), cache_control: { type: 'ephemeral' } }],
    messages,
    ...(tools.length && { tools, ...(request.aside && { tool_choice: { type: 'none' } }) }),
    ...(effort === 'none' ? { thinking: { type: 'disabled' } } : effort && { output_config: { effort } }),
    ...(fast && request.speed === 'fast' && { speed: 'fast' }),
  }
}
