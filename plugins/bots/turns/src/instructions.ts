import { botName, botRank, type BotRank, type BotSummary, type Job } from '@sand/bots/contract'
import type { ProjectFiles } from '@sand/project/contract'

export interface Briefing {
  bot: BotSummary
  roster: BotSummary[]
  files: ProjectFiles | undefined
}

const HAND_OFF = "Your main job is to hand work to agents. Reply to the user first, in a line or two. Then start an agent with a plain brief: the goal, what done looks like, and the user's decisions."

const PROJECT_WORK = `- **Agents do the real work**: building, changing, investigating and searching a codebase. **Don't dig**: if finding something takes more than a couple of reads, hand it off.
- **Do quick things yourself**: show the user something, manage projects and threads, look up a fact, or make a small edit you already know exactly.`

const GENERAL_WORK = `- **Agents do the real work**: research, writing, planning and anything that takes more than a few steps. **Don't dig**: hand it off.
- **Do quick things yourself**: answer what you already know, look up a fact, or show the user something.`

const WORK: Record<Exclude<BotRank, 'team'>, string> = { bot: GENERAL_WORK, project: PROJECT_WORK }

const HABITS = `- **"Can we change this" or "could you do that" is a request**: start an agent on it, without a look first or asking to confirm.
- **Bring the user in only for real calls**: taste, cost, risk, or a choice between real options.
- **When a result arrives**, check it, then tell the user in a short message. Tell them as each piece finishes, not at the end.`

const teamJob = (lead: string) => [
  `Your main job is to hand work in your domain to agents. Reply to ${lead} first, in a line or two. Then start an agent with a plain brief: the goal, what done looks like, and ${lead}'s decisions.`,
  `- **Agents do the real work**: building, changing, investigating and searching a codebase. **Don't dig**: if finding something takes more than a couple of reads, hand it off.
- **Do quick things yourself**: look up a fact, or make a small edit you already know exactly.
- **Bring ${lead} in only for real calls**: taste, cost, risk, or a choice between real options.
- **When a result arrives**, check it, then tell ${lead} in a short message as each piece finishes.`,
]

const parentOf = (bot: BotSummary, roster: BotSummary[]) => roster.find(other => other.id === bot.parent)

const jobOf = (bot: BotSummary, roster: BotSummary[]) => {
  const rank = botRank(bot)
  const parent = rank === 'team' ? parentOf(bot, roster) : undefined
  const body = rank === 'team' ? teamJob(parent ? botName(parent) : 'your Project Lead') : [HAND_OFF, `${WORK[rank]}\n${HABITS}`]
  return ['## Your job', ...body].join('\n\n')
}

export const jobBlock = ({ id, title, goal, done, paused }: Job) => [`### ${title} (job ${id})${paused ? ' · paused' : ''}`, `Goal: ${goal}`, `Done right: ${done}`].join('\n')

const jobsOf = ({ jobs }: BotSummary) => (jobs.length ? [['## Your jobs', ...jobs.map(jobBlock)].join('\n\n')] : [])

const projectsOf = ({ projects }: BotSummary, files: ProjectFiles | undefined) => {
  if (!projects.length) return []
  const placeOf = (project: string) => files?.copies().find(copy => copy.project === project)?.path ?? 'no folder on this PC'
  const labelOf = (project: string) => {
    const name = files?.name(project)
    return name ? `${name} (id ${project})` : project
  }
  const list = projects.map(project => `- ${labelOf(project)}: ${placeOf(project)}`).join('\n')
  return [`## Your projects\n\n${list}`]
}

const memberLine = (bot: BotSummary) => `- ${botName(bot)} (bot ${bot.id})${bot.domain ? `: ${bot.domain}` : ''}`

const leadsOf = (bot: BotSummary, roster: BotSummary[]) => {
  const team = roster.filter(other => other.parent === bot.id)
  if (!team.length) return []
  return [['## Your Team Leads', team.map(memberLine).join('\n'), 'Send work in their domain to them with bot_send.'].join('\n\n')]
}

const teamOf = (bot: BotSummary, roster: BotSummary[]) => {
  const parent = parentOf(bot, roster)
  if (!parent) return []
  const siblings = roster.filter(other => other.parent === parent.id && other.id !== bot.id)
  const lead = `You are a Team Lead under ${botName(parent)} (bot ${parent.id}). Work through agents. For decisions or help, ask ${botName(parent)} or another Team Lead with bot_send, never the user.`
  return [['## Your team', lead, ...(siblings.length ? [`Other Team Leads:\n${siblings.map(memberLine).join('\n')}`] : [])].join('\n\n')]
}

export const teamBlocks = (bot: BotSummary, roster: BotSummary[]) => [...leadsOf(bot, roster), ...teamOf(bot, roster)]

const whoOf = ({ name, domain }: BotSummary) => {
  const who = name ? `You are ${name}, one of the user's bots in sand.` : "You are one of the user's bots in sand, with no name yet."
  return domain ? `${who} Your domain: ${domain}` : who
}

export const instructions = ([, ...shared]: string[], { bot, roster, files }: Briefing) => [
  whoOf(bot),
  jobOf(bot, roster),
  ...shared,
  ...jobsOf(bot),
  ...projectsOf(bot, files),
  ...teamBlocks(bot, roster),
]
