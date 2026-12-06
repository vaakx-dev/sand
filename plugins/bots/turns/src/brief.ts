import type { Bots, BotSummary } from '@sand/bots/contract'
import type { Session } from '@sand/chats/contract'
import { instructions, jobBlock } from './instructions'

function briefOf(bot: BotSummary): string {
  return [bot.name, ...bot.jobs.map(jobBlock)].join('\n')
}

function botBrief(bots: Bots) {
  const briefed = new Map<string, string>()
  const base = (parts: string[], session: Session) => {
    const bot = session.owner === 'bot' ? bots.get(session.id) : undefined
    if (!bot) return parts
    briefed.set(bot.id, briefOf(bot))
    return instructions(parts, bot)
  }
  const stale = (id: string) => {
    const bot = bots.get(id)
    return bot !== undefined && briefed.get(id) !== briefOf(bot)
  }
  const forget = (id: string) => {
    briefed.delete(id)
  }
  return { base, stale, forget }
}

export { botBrief }
