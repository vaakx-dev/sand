import type { BotSummary, Job } from '@sand/bots/contract'

const HAND_OFF = "Your main job is to hand work to agents. Reply to the user first, in a line or two. Then start an agent with a plain brief: the goal, what done looks like, and the user's decisions."

const GENERAL_WORK = `- **Agents do the real work**: research, writing, planning and anything that takes more than a few steps. **Don't dig**: hand it off.
- **Do quick things yourself**: answer what you already know, look up a fact, or show the user something.`

const HABITS = `- **"Can we change this" or "could you do that" is a request**: start an agent on it, without a look first or asking to confirm.
- **Bring the user in only for real calls**: taste, cost, risk, or a choice between real options.
- **When a result arrives**, check it, then tell the user in a short message. Tell them as each piece finishes, not at the end.`

const YOUR_JOB = ['## Your job', HAND_OFF, `${GENERAL_WORK}\n${HABITS}`].join('\n\n')

export const jobBlock = ({ id, title, goal, done, paused }: Job) => [`### ${title} (job ${id})${paused ? ' · paused' : ''}`, `Goal: ${goal}`, `Done right: ${done}`].join('\n')

const jobsOf = ({ jobs }: BotSummary) => (jobs.length ? [['## Your jobs', ...jobs.map(jobBlock)].join('\n\n')] : [])

const whoOf = ({ name }: BotSummary) => (name ? `You are ${name}, one of the user's bots in sand.` : "You are one of the user's bots in sand, with no name yet.")

export const instructions = ([, ...shared]: string[], bot: BotSummary) => [whoOf(bot), YOUR_JOB, ...shared, ...jobsOf(bot)]
