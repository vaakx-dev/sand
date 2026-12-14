import type { Kit } from '@sand/ui-kit/contract'
import { joinDisposers } from '@sand/util'
import { Watch } from '@sand/web-client/web/contract'
import { derive, effect, untrack } from '@sand/reactive'
import type { Parts } from '../parts'
import { agentName } from '../work'
import { holdSlot, type HoldParts } from './hold'

interface ChatParts extends HoldParts {
  parts: Parts
  id: string
  shown(): boolean
}

function emptyChat(kit: Kit) {
  return kit.emptyState({
    text: 'No messages yet. Say what it should take care of.',
  })
}

function composerExtras(chat: ChatParts) {
  const { ctx } = chat.parts
  return joinDisposers(
    ctx.composer.placeholder(() => `Message ${agentName(chat.agent() ?? {})}`),
    holdSlot(ctx.kit, chat, ctx.composer),
  )
}

function chatView(chat: ChatParts) {
  const shown = derive(chat.shown)
  effect(() => (shown.get() ? untrack(() => composerExtras(chat)) : undefined))
  const look = { empty: () => emptyChat(chat.parts.ctx.kit) }
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Watch source={chat.parts.threadView}>{found => found?.render(chat.id, look) ?? null}</Watch>
    </div>
  )
}

export { chatView, type ChatParts }
