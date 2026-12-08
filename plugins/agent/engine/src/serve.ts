import type { Prompt, UserContent } from '@sand/chats/contract'
import { server, sessionOpened } from '@sand/server/contract'
import { head, joinDisposers } from '@sand/util'
import type { EngineContext } from './context'
import { helloTurns, type PendingItem, turnChange, turnChangeWire, type TurnInfo, turnPending, turnPendingWire, type Turns } from './contract'

const MAX_WIRE_LABEL_CHARS = 240
const MAX_WIRE_PROMPT_CHARS = 4_000
const MAX_WIRE_PENDING_BLOCKS = 32

function slimPromptBlocks(blocks: UserContent[]): UserContent[] {
  let remaining = MAX_WIRE_PROMPT_CHARS
  const kept: UserContent[] = []
  for (const block of blocks.slice(0, MAX_WIRE_PENDING_BLOCKS)) {
    if (block.type !== 'text') {
      kept.push(block)
      continue
    }
    if (remaining <= 0) break
    const text = head(block.text, remaining)
    remaining -= text.length
    const typed = block.typed === undefined ? undefined : head(block.typed, MAX_WIRE_PROMPT_CHARS)
    kept.push({ ...block, text, ...(typed !== undefined && { typed }) })
  }
  return kept
}

function slimPrompt(prompt: Prompt): Prompt {
  if (typeof prompt === 'string') return head(prompt, MAX_WIRE_PROMPT_CHARS)
  return slimPromptBlocks(prompt)
}

function slimPending(items: PendingItem[]): PendingItem[] {
  return items.map(item => ({
    ...item,
    label: head(item.label, MAX_WIRE_LABEL_CHARS),
    prompt: slimPrompt(item.prompt),
  }))
}

function serveTurns(ctx: EngineContext, service: Turns, live: () => TurnInfo[]) {
  const byChat = () => Object.fromEntries(live().map(info => [info.session, info]))

  ctx.on(sessionOpened, (opened, chat) => ({ ...opened, pending: slimPending(service.pending(chat)) }))
  ctx.watch(server, found => {
    if (!found) return
    return joinDisposers(
      found.hello(helloTurns, byChat, { fresh: true }),
      ctx.on(turnChange, info => found.broadcast(turnChangeWire, [{ $session: { id: info.session } }, info])),
      ctx.on(turnPending, chat => found.broadcast(turnPendingWire, [chat.id, slimPending(service.pending(chat))])),
    )
  })
}

export { serveTurns }
