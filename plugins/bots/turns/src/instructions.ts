import type { BotSummary, Job } from '@sand/bots/contract'
import { replaceIntro } from '@sand/prompt/contract'

function jobBlock({ id, title, goal, done, paused }: Job): string {
  const header = `### ${title} (job ${id})${paused ? ' · paused' : ''}`
  return [header, `Goal: ${goal}`, `Done right: ${done}`].join('\n')
}

function jobsOf({ jobs }: BotSummary): string[] {
  if (!jobs.length) return []
  return [['## Your jobs', ...jobs.map(jobBlock)].join('\n\n')]
}

function instructions(parts: string[], bot: BotSummary): string[] {
  return [...replaceIntro(parts, 'bot', { name: bot.name }), ...jobsOf(bot)]
}

export { instructions, jobBlock }
