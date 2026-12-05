import { type BotSummary, bots, morningEntry } from '@sand/bots/contract'
import { sessions } from '@sand/chats/contract'
import { schedules, systemZone } from '@sand/schedules/contract'
import { definePlugin } from 'drydock'
import { morningOf } from './morning'

const owner = 'bot-morning'

const EVERY_MORNING = '0 8 * * *'

const working = (bot: BotSummary) => !bot.paused

export default definePlugin({
  name: 'bot-morning',
  description:
    "Every morning at 8:00, posts a short summary of each bot's jobs in its chat: what needs the user, what ran and what is paused. Team Leads post none; their jobs join their Project Lead's, named",
  inject: { bots, sessions, schedules },
  apply(ctx) {
    const post = async (due: number) => {
      const roster = ctx.bots.list().filter(working)
      const teamOf = (lead: BotSummary) => roster.filter(bot => bot.parent === lead.id)
      for (const bot of roster.filter(bot => bot.parent === null)) {
        const morning = morningOf(bot, teamOf(bot), due)
        if (morning.lines.length) ctx.sessions.require(bot.id).append(morningEntry, morning)
      }
    }
    ctx.effect(() => ctx.schedules.handle(owner, (_schedule, fire) => post(fire.due)))
    if (!ctx.schedules.list(owner).length) ctx.schedules.create({ owner, subject: 'bots', when: { kind: 'cron', cron: EVERY_MORNING, zone: systemZone() }, missed: 'run' })
  },
})
