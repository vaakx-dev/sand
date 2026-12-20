import type { LLMEvent } from '@sand/accounts/contract'
import type { Message, TextBlock, ThinkingBlock } from '@sand/chats/contract'

const MAX_CHARS = 131_072
const MAX_BLOCKS = 256
const flushEvery = 2_000

export interface PartialReply {
  observe(event: LLMEvent): void
  message(): Message | undefined
  clear(): void
  stop(): void
}

export const createPartial = (save: (message: Message | undefined) => boolean): PartialReply => {
  const blocks = new Map<number, TextBlock | ThinkingBlock>()
  const size = (block: TextBlock | ThinkingBlock) => block.type === 'text' ? block.text.length : block.thinking.length + (block.signature?.length ?? 0)
  let changed = false
  let length = 0

  function clear() {
    blocks.clear()
    length = 0
    changed = false
  }

  const message = (): Message | undefined => {
    const content = [...blocks.entries()].sort(([a], [b]) => a - b).map(([, block]) => block)
    const spoken = content.some(block => block.type === 'text' && block.text.trim())
    if (!spoken) return undefined
    return { role: 'assistant', content: content.filter(block => block.type !== 'text' || block.text.trim()) }
  }

  const timer = setInterval(() => {
    if (!changed) return
    changed = !save(message())
  }, flushEvery)

  return {
    observe(event) {
      if (event.type === 'start') {
        clear()
        changed = true
        return
      }
      if (event.type !== 'text' && event.type !== 'block') return
      const current = blocks.get(event.index)
      if (!current && blocks.size >= MAX_BLOCKS) return
      const before = current ? size(current) : 0
      const budget = MAX_CHARS - length + before
      let next: TextBlock | ThinkingBlock
      if (event.type === 'text') {
        const previous = current?.type === 'text' ? current.text : ''
        next = { type: 'text', text: previous + event.text.slice(0, budget - previous.length) }
      } else if (event.block.type === 'text') {
        next = { type: 'text', text: event.block.text.slice(0, budget) }
      } else if (event.block.type === 'thinking' && size(event.block) <= budget / 2) {
        next = event.block
      } else return
      length += size(next) - before
      blocks.set(event.index, next)
      changed = true
    },
    message,
    clear,
    stop: () => clearInterval(timer),
  }
}
