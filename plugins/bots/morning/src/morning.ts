import { botName, type BotSummary, byStatus, type Job, type MorningEntry, type MorningFrom, type MorningLine } from '@sand/bots/contract'

interface Owned {
  job: Job
  from?: MorningFrom
}

const DAY_MS = 86_400_000

const recentText = (job: Job, since: number) => {
  const recent = job.runs.filter(run => run.at >= since)
  const worked = recent.find(run => run.outcome !== 'nothing')
  if (worked) return worked.summary
  return recent.length ? 'Nothing to do' : 'No runs since yesterday'
}

const textOf = (job: Job, since: number) => {
  switch (job.status) {
    case 'needs':
      return job.ask?.question ?? ''
    case 'paused':
      return ''
    case 'on':
      return recentText(job, since)
  }
}

const lineOf = ({ job, from }: Owned, since: number): MorningLine => ({
  job: job.id,
  title: job.title,
  status: job.status,
  text: textOf(job, since),
  ...(from && { from }),
})

const teamJobs = (member: BotSummary): Owned[] => member.jobs.map(job => ({ job, from: { bot: member.id, name: botName(member) } }))

export const morningOf = (bot: BotSummary, team: BotSummary[], at: number): MorningEntry => {
  const owned = [...bot.jobs.map(job => ({ job })), ...team.flatMap(teamJobs)]
  return { lines: owned.toSorted((first, second) => byStatus(first.job, second.job)).map(each => lineOf(each, at - DAY_MS)) }
}
