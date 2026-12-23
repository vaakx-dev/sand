import type { Prompt, UserContent } from '@sand/chats/contract'
import { server, sessionOpened } from '@sand/server/contract'
import { head, joinDisposers } from '@sand/util'
import type { EngineContext } from './context'
import { helloTurns, type PendingItem, turnChange, turnChangeWire, type TurnInfo, turnPending, turnPendingWire, type Turns } from './contract'

const MAX_WIRE_LABEL_CHARS = 240
const MAX_WIRE_PROMPT_CHARS = 4_000
const MAX_WIRE_PENDING_BLOCKS = 32

function preview(text: string, limit: number) {
  if (text.length <= limit) return text
  const opening = /^\s*<([a-z][\w-]*)>/.exec(text)
  if (!opening) return head(text, limit)
  const closing = `</${opening[1]}>`
  if (!text.trimEnd().endsWith(closing)) return head(text, limit)
  const result = text.indexOf('<result>')
  const end = text.lastIndexOf('</result>')
  const suffix = result >= 0 && end > result ? text.slice(end) : closing
  const budget = limit - suffix.length - 1
  if (budget >= opening[0].length && (suffix === closing || budget >= result + '<result>'.length)) {
    return head(text, budget) + '…' + suffix
  }
  if (opening[0].length + closing.length >= limit) return ''
  return opening[0] + '…' + closing
}

function slimPromptBlocks(blocks: UserContent[]): UserContent[] {
  let remaining = MAX_WIRE_PROMPT_CHARS
  const kept: UserContent[] = []
  for (const block of blocks.slice(0, MAX_WIRE_PENDING_BLOCKS)) {
    if (block.type !== 'text') {
      kept.push(block)
      continue
    }
    if (remaining <= 0) break
    const text = preview(block.text, remaining)
    remaining -= text.length
    const typed = block.typed === undefined ? undefined : preview(block.typed, MAX_WIRE_PROMPT_CHARS)
    kept.push({ ...block, text, ...(typed !== undefined && { typed }) })
  }
  return kept
}

function slimPrompt(prompt: Prompt): Prompt {
  if (typeof prompt === 'string') return preview(prompt, MAX_WIRE_PROMPT_CHARS)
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
