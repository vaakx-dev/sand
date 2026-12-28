import { type LLMEvent, llmEvent, type LLMRequest } from '@sand/accounts/contract'
import { jsonPreview, type Message, type ToolCallBlock } from '@sand/chats/contract'
import { conceal, concealBlock, type Secrets } from '@sand/tools/contract'
import { untilAborted } from '@sand/util'
import type { EngineContext } from '../context'
import type { TurnRun } from './turn'

const MAX_REPLY_CHARS = 1_048_576

function checkSize(value: unknown) {
  if (jsonPreview(value, MAX_REPLY_CHARS).truncated) throw new Error('The model reply exceeded the storage limit. Ask for a smaller reply or tool call.')
}

const YIELD_AFTER_MS = 16

const yieldToLoop = () => new Promise<void>(resolve => setTimeout(resolve, 0))

const visibleEvents = (secrets: Secrets) => {
  const hidden = new Set<number>()
  return (event: LLMEvent): LLMEvent | undefined => {
    switch (event.type) {
      case 'start':
        hidden.clear()
        return event
      case 'tool_call':
        if (secrets.has(event.name)) hidden.add(event.index)
        return event
      case 'tool_input':
        return hidden.has(event.index) ? undefined : event
      case 'block':
        return { ...event, block: concealBlock(event.block, secrets) }
      case 'done':
        return { ...event, message: conceal(event.message, secrets) }
      default:
        return event
    }
  }
}

function uniqueCalls(message: Message, previous: Set<string>): Message {
  const calls = new Map<string, ToolCallBlock>()
  const content = message.content.filter(block => {
    if (block.type !== 'tool_call') return true
    if (previous.has(block.id)) throw new Error('The model reused a tool call ID from an earlier step. No tools from this reply ran.')
    const first = calls.get(block.id)
    if (first) {
      if (!Bun.deepEquals(first, block)) throw new Error('The model sent different tools or inputs with the same call ID. No tools from this reply ran.')
      return false
    }
    calls.set(block.id, block)
    return true
  })
  for (const id of calls.keys()) previous.add(id)
  return content.length === message.content.length ? message : { ...message, content }
}

async function streamStep(ctx: EngineContext, request: LLMRequest, { session, signal, partial, callIds }: TurnRun) {
  signal.throwIfAborted()
  const events = ctx.llm.stream(request, signal)[Symbol.asyncIterator]()
  const visible = visibleEvents(ctx.tools.secrets())
  try {
    let sliceStart = performance.now()
    for (let next = await untilAborted(events.next(), signal); !next.done; next = await untilAborted(events.next(), signal)) {
      const raw = next.value
      if (raw.type === 'block') checkSize(raw.block)
      if (raw.type === 'done') checkSize(raw)
      const event = raw.type === 'done' ? { ...raw, message: uniqueCalls(raw.message, callIds) } : raw
      partial.observe(event)
      const shown = visible(event)
      if (shown) ctx.emit(llmEvent, shown, session)
      if (event.type === 'done') return event
      if (performance.now() - sliceStart >= YIELD_AFTER_MS) {
        await untilAborted(yieldToLoop(), signal)
        sliceStart = performance.now()
      }
    }
  } finally {
    void events.return?.(undefined)?.catch(() => {})
  }
  throw new Error('Model stream ended without a final message')
}

export { streamStep }
