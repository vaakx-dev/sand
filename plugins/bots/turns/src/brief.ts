import type { Bots, BotSummary } from '@sand/bots/contract'
import type { Session } from '@sand/chats/contract'
import type { ProjectFiles } from '@sand/project/contract'
import { instructions, jobBlock, teamBlocks } from './instructions'

const briefOf = (bot: BotSummary, roster: BotSummary[]) =>
  [bot.name, bot.domain, ...bot.jobs.map(jobBlock), bot.projects.join(), ...teamBlocks(bot, roster)].join('\n')

export const botBrief = (bots: Bots, files: () => ProjectFiles | undefined) => {
  const briefed = new Map<string, string>()
  const base = (parts: string[], session: Session) => {
    const bot = session.owner === 'bot' ? bots.get(session.id) : undefined
    if (!bot) return parts
    const roster = bots.list()
    briefed.set(bot.id, briefOf(bot, roster))
    return instructions(parts, { bot, roster, files: files() })
  }
  const stale = (id: string) => {
    const bot = bots.get(id)
    return bot !== undefined && briefed.get(id) !== briefOf(bot, bots.list())
  }
  return { base, stale, forget: (id: string) => void briefed.delete(id) }
}
