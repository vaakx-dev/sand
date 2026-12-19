import { type LLMEvent, llmEvent, type LLMRequest } from '@sand/accounts/contract'
import { jsonPreview } from '@sand/chats/contract'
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

async function streamStep(ctx: EngineContext, request: LLMRequest, { session, signal, partial }: TurnRun) {
  signal.throwIfAborted()
  const events = ctx.llm.stream(request, signal)[Symbol.asyncIterator]()
  const visible = visibleEvents(ctx.tools.secrets())
  try {
    let sliceStart = performance.now()
    for (let next = await untilAborted(events.next(), signal); !next.done; next = await untilAborted(events.next(), signal)) {
      const event = next.value
      if (event.type === 'block') checkSize(event.block)
      if (event.type === 'done') checkSize(event)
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
