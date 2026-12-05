import { botChange, botRank, botRemove, bots, stopsWork } from '@sand/bots/contract'
import { sessions } from '@sand/chats/contract'
import { type ConversationRef, turnHold } from '@sand/engine/contract'
import { orchestrator } from '@sand/orchestrator/contract'
import { projectFiles } from '@sand/project/contract'
import { promptBase } from '@sand/prompt/contract'
import { stepPrepare } from '@sand/provider-threads/contract'
import { tools } from '@sand/tools/contract'
import { turns } from '@sand/turns-contract/contract'
import { definePlugin } from 'drydock'
import { botBrief } from './brief'
import { botOwner } from './owner'

const THREAD_START = 'thread_start'

export default definePlugin({
  name: 'bot-turns',
  description: "Adds a bot's extras to its chat's turns: its name, jobs, projects and team in its prompt, no turns while it is paused or at a spend or rate limit, and no new threads from Team Leads",
  inject: { bots, sessions, turns },
  apply(ctx) {
    const brief = botBrief(ctx.bots, () => ctx.get(projectFiles))
    const underTeamLead = (conversation: ConversationRef) => {
      const bot = ctx.bots.acting(conversation)
      return bot !== undefined && botRank(bot) === 'team'
    }

    ctx.on(promptBase, (parts, session) => brief.base(parts, session))
    ctx.on(stepPrepare, async (_request, conversation) => (conversation.owner === 'bot' && brief.stale(conversation.id)) || undefined)
    ctx.on(turnHold, conversation => ctx.bots.held(conversation.id) || undefined)
    ctx.watch(orchestrator, found => found?.owner('bot', botOwner(ctx.bots)))
    ctx.watch(tools, found => found?.restrict((tool, conversation) => tool !== THREAD_START || !underTeamLead(conversation)))
    ctx.on(botChange, bot => {
      const chat = stopsWork(bot) && ctx.sessions.open(bot.id)
      if (chat) ctx.turns.interrupt(chat)
    })
    ctx.on(botRemove, brief.forget)
  },
})
