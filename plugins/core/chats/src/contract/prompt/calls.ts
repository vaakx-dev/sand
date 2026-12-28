import type { Message, ToolCallBlock, ToolResultBlock } from '..'

export const secretMark = '[secret, hidden after use]'

export const refused = 'Not run: the response was refused.'

export const truncated = 'Not run: the response hit max_tokens before this call was complete. Retry with a smaller input.'

export const unrecorded = 'No result: this call was interrupted. It may have finished; check before repeating it.'

export const errorResult = (call: ToolCallBlock, text: string): ToolResultBlock => ({
  type: 'tool_result',
  callId: call.id,
  content: [{ type: 'text', text }],
  isError: true,
})

export const skip = (calls: ToolCallBlock[], reason: string) => calls.map(call => errorResult(call, reason))

export class CallBatch {
  private readonly calls = new Map<string, ToolCallBlock>()
  readonly conflicts = new Set<string>()

  get ids() {
    return this.calls.keys()
  }

  add(call: ToolCallBlock) {
    const first = this.calls.get(call.id)
    if (first) {
      if (!Bun.deepEquals(first, call)) this.conflicts.add(call.id)
      return false
    }
    this.calls.set(call.id, call)
    return true
  }

  unique(message: Message): Message {
    const content = message.content.filter(block => block.type !== 'tool_call' || this.add(block))
    return content.length === message.content.length ? message : { ...message, content }
  }
}

export const callsOf = (message: Message) => message.content.filter((block): block is ToolCallBlock => block.type === 'tool_call')
