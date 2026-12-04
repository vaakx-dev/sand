import { plural } from '@sand/util'
import type { BotSummary } from '@sand/bots/contract'
import type { FaceState } from '@sand/ui-kit/contract'
import type { Status } from '@sand/ui-shell/contract'
import type { Thread } from '@sand/web-client/contract'

type BotChat = Pick<Thread, 'waiting' | 'childWaiting'>

const replyStart = (bot: BotSummary) => (bot.status === 'working' && bot.last ? [bot.last.at] : [])

const starts = (bot: BotSummary) => [...replyStart(bot), ...bot.subagents, ...bot.background]

const working = (bot: BotSummary) => bot.status === 'working' || bot.subagents.length > 0 || bot.background.length > 0

export const workingSince = (bot: BotSummary) => {
  const found = starts(bot)
  return found.length ? Math.min(...found) : undefined
}

const waiting = (bot: BotSummary, chat?: BotChat) =>
  bot.status === 'waiting' || Boolean(chat?.waiting || chat?.childWaiting) || bot.jobs.some(job => job.status === 'needs')

export const botStatus = (bot: BotSummary, chat?: BotChat): Status | undefined => {
  if (waiting(bot, chat)) return 'waiting'
  return working(bot) ? 'running' : undefined
}

export const faceStateOf = (bot: BotSummary, chat?: BotChat): FaceState | undefined => {
  const status = botStatus(bot, chat)
  return status === 'running' || status === 'waiting' ? status : undefined
}

const lastText = (bot: BotSummary) => (bot.last?.gist ?? bot.last?.text)?.trim() || undefined

const jobsText = (bot: BotSummary) => (bot.background.length ? `${plural(bot.background.length, 'job')} working` : undefined)

export const statusLine = (bot: BotSummary) => {
  const asking = bot.jobs.find(job => job.status === 'needs')
  if (asking) return `${asking.title} needs you`
  const jobs = jobsText(bot)
  if (jobs) return jobs
  if (bot.status === 'working') return 'Working'
  if (bot.status === 'failed') return 'Failed'
  return lastText(bot)
}
