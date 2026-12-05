import { botName, type BotSummary, type Job } from '@sand/bots/contract'

const dollars = (value: number) => `$${value.toFixed(2)}`

const lastOf = ({ runs: [latest] }: Job) => latest && (latest.outcome === 'nothing' ? 'Nothing to do' : latest.summary)

const jobHead = (job: Job) => `${job.id} "${job.title}" (${job.status})`

const jobText = (job: Job) => {
  const last = lastOf(job)
  return [
    `- ${jobHead(job)}`,
    `  Goal: ${job.goal}`,
    `  Done right: ${job.done}`,
    job.ask && `  Asks the user: ${job.ask.question}`,
    last && `  Last run: ${last}`,
  ]
    .filter(Boolean)
    .join('\n')
}

const spendOf = ({ spent, budget }: BotSummary) => (budget === null ? `spent ${dollars(spent)} this month, no limit` : `spent ${dollars(spent)} of ${dollars(budget)} this month`)

const botLine = (bot: BotSummary) => {
  const state = [bot.status, bot.hold === 'paused' && 'paused', bot.limit?.reason].filter(Boolean).join(', ')
  const projects = bot.projects.length ? `projects ${bot.projects.join(', ')}` : 'no projects'
  const team = [bot.parent && `Team Lead under ${bot.parent}`, bot.domain && `domain: ${bot.domain}`].filter(Boolean)
  return [`${bot.id} "${botName(bot)}": ${state}`, ...team, projects, spendOf(bot)].join('; ')
}

const botText = (bot: BotSummary) => [botLine(bot), ...(bot.jobs.length ? ['Jobs:', ...bot.jobs.map(jobText)] : ['No jobs.'])].join('\n')

const botsText = (bots: BotSummary[]) => (bots.length ? bots.map(botText).join('\n\n') : 'No bots.')

const reportText = (job: Job, { question }: { question?: string }) => {
  if (job.ask) return `Reported. Job ${jobHead(job)} asks the user: ${job.ask.question}`
  if (question) return `Reported. Job ${jobHead(job)}; your Project Lead gets the question.`
  return `Reported. Job ${jobHead(job)}.`
}

export { botLine, botsText, jobHead, reportText }
