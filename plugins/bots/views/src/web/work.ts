import { plural } from '@sand/util'
import { botName, botRank, stopsWork, type BotSummary } from '@sand/bots/contract'
import type { FaceState } from '@sand/ui-kit/contract'
import type { Status } from '@sand/ui-shell/contract'
import type { Thread } from '@sand/web-client/contract'

type BotChat = Pick<Thread, 'waiting' | 'childWaiting'>

type ChatOf = (bot: string) => BotChat | undefined

const replyStart = (bot: BotSummary) => (bot.status === 'working' && bot.last ? [bot.last.at] : [])

const starts = (bot: BotSummary) => [...replyStart(bot), ...bot.subagents, ...bot.background]

export const working = (bot: BotSummary) => bot.status === 'working' || bot.subagents.length > 0 || bot.background.length > 0

const earliest = (bots: BotSummary[]) => {
  const found = bots.flatMap(starts)
  return found.length ? Math.min(...found) : undefined
}

export const workingSince = (bot: BotSummary) => earliest([bot])

const waiting = (bot: BotSummary, chat?: BotChat) =>
  bot.status === 'waiting' || Boolean(chat?.waiting || chat?.childWaiting) || bot.jobs.some(job => job.status === 'needs')

const asksUser = (bot: BotSummary, chat?: BotChat) => botRank(bot) !== 'team' && waiting(bot, chat)

export const botStatus = (bot: BotSummary, chat?: BotChat): Status | undefined => {
  if (asksUser(bot, chat)) return 'waiting'
  return working(bot) ? 'running' : undefined
}

export const faceStateOf = (bot: BotSummary, chat?: BotChat): FaceState | undefined => {
  const status = botStatus(bot, chat)
  return status === 'running' || status === 'waiting' ? status : undefined
}

export const teamStatus = (lead: BotSummary, team: BotSummary[], chatOf: ChatOf): Status | undefined => {
  const all = [lead, ...team]
  if (waiting(lead, chatOf(lead.id))) return 'waiting'
  if (team.some(bot => waiting(bot, chatOf(bot.id)))) return 'team'
  if (all.some(working)) return 'running'
  return all.some(stopsWork) ? 'stopped' : undefined
}

export const teamSince = (lead: BotSummary, team: BotSummary[]) => earliest([lead, ...team])

const lastText = (bot: BotSummary) => (bot.last?.gist ?? bot.last?.text)?.trim() || undefined

const jobsText = (bot: BotSummary) => (bot.background.length ? `${plural(bot.background.length, 'job')} working` : undefined)

const ownLine = (bot: BotSummary) => {
  const jobs = jobsText(bot)
  if (jobs) return jobs
  if (bot.status === 'working') return 'Working'
  if (bot.status === 'failed') return 'Failed'
  return lastText(bot)
}

export const statusLine = (bot: BotSummary) => {
  const asking = bot.jobs.find(job => job.status === 'needs')
  return asking ? `${asking.title} needs you` : ownLine(bot)
}

export const memberLine = (member: BotSummary, lead: BotSummary, chat?: BotChat) => (waiting(member, chat) ? `With ${botName(lead)}` : ownLine(member))

export const heldText = ({ hold, limit }: Pick<BotSummary, 'hold' | 'limit'>) => {
  if (hold === 'paused') return 'Paused'
  return limit?.stops ? 'At limit' : undefined
}
