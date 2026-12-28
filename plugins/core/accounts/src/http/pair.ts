import { type Block, CallBatch, type Message, type ToolResultBlock, unrecorded } from '@sand/chats/contract'

const unfinished = (callId: string): ToolResultBlock => ({ type: 'tool_result', callId, content: [{ type: 'text', text: unrecorded }], isError: true })

const merge = (messages: Message[]) =>
  messages.reduce<Message[]>((merged, message) => {
    const last = merged.at(-1)
    if (last?.role === message.role) merged[merged.length - 1] = { ...last, content: [...last.content, ...message.content] }
    else merged.push(message)
    return merged
  }, [])

const answer = (message: Message, calls: string[]): Message => {
  const results = new Map(message.content.flatMap(block => (block.type === 'tool_result' ? [[block.callId, block] as const] : [])))
  const rest = message.content.filter(block => block.type !== 'tool_result')
  return { ...message, content: [...calls.map(id => results.get(id) ?? unfinished(id)), ...rest] }
}

const callsOf = (content: Block[]) => content.flatMap(block => (block.type === 'tool_call' ? [block.id] : []))

export function replayHistory(messages: Message[]): Message[] {
  let batch = new CallBatch()
  return merge(messages).map(message => {
    if (message.role === 'user') {
      if (!batch.conflicts.size) return message
      const content = message.content.filter(block => block.type !== 'tool_result' || !batch.conflicts.has(block.callId))
      return { ...message, content }
    }
    batch = new CallBatch()
    const unique = batch.unique(message)
    if (!batch.conflicts.size) return unique
    const content = unique.content.map(block =>
      block.type === 'tool_call' && batch.conflicts.has(block.id) ? { type: 'text' as const, text: '[Conflicting tool calls and their result omitted.]' } : block,
    )
    return { ...unique, content }
  })
}

export const pair = (messages: Message[]): Message[] => {
  const merged = replayHistory(messages)
  return merged.flatMap((message, index) => {
    if (message.role === 'assistant') return [message]
    const previous = merged[index - 1]
    const answered = answer(message, previous ? callsOf(previous.content) : [])
    return answered.content.length ? [answered] : []
  })
}
