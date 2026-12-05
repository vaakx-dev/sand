import { botChange, botRemove, bots, stopsWork } from '@sand/bots/contract'
import { sessions } from '@sand/chats/contract'
import { turnHold } from '@sand/engine/contract'
import { orchestrator } from '@sand/orchestrator/contract'
import { promptBase } from '@sand/prompt/contract'
import { stepPrepare } from '@sand/provider-threads/contract'
import { turns } from '@sand/turns-contract/contract'
import { definePlugin } from 'drydock'
import { botBrief } from './brief'
import { botOwner } from './owner'

export default definePlugin({
  name: 'bot-turns',
  description: "Adds a bot's extras to its chat's turns: its name and jobs in its prompt, and no turns while it is paused or at a spend or rate limit",
  inject: { bots, sessions, turns },
  apply(ctx) {
    const brief = botBrief(ctx.bots)

    ctx.on(promptBase, (parts, session) => brief.base(parts, session))
    ctx.on(stepPrepare, async (_request, conversation) => (conversation.owner === 'bot' && brief.stale(conversation.id)) || undefined)
    ctx.on(turnHold, conversation => ctx.bots.held(conversation.id) || undefined)
    ctx.watch(orchestrator, found => found?.owner('bot', botOwner(ctx.bots)))
    ctx.on(botChange, bot => {
      const chat = stopsWork(bot) && ctx.sessions.open(bot.id)
      if (chat) ctx.turns.interrupt(chat)
    })
    ctx.on(botRemove, brief.forget)
  },
})
