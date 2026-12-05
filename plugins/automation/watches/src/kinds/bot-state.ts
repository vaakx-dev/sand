import { botName, type Bots, type BotSummary, messageProblem } from '@sand/bots/contract'
import { dollars, joinDisposers, oneLine } from '@sand/util'
import type { Dispose } from 'drydock'
import { z } from 'zod'
import type { Kind, KindContext } from '../contract'

const aspects = ['status', 'hold', 'jobs', 'spend'] as const

const input = z.object({
  bot: z.string().min(1).describe('The bot id, from bot_list'),
  follow: z
    .array(z.enum(aspects))
    .min(1)
    .default(['status', 'hold', 'jobs'])
    .describe('What to report: status (idle, working, waiting, failed), hold (paused or at its limit), jobs (runs and questions), spend'),
  spend_step: z.number().positive().default(1).describe('With spend, report each time spending passes another multiple of this many dollars'),
})

type Input = z.output<typeof input>

const jobSnapshot = z.object({ title: z.string(), status: z.string(), ran: z.number(), question: z.string().optional() })

const snapshot = z.object({
  status: z.string(),
  hold: z.string().nullable(),
  steps: z.number(),
  jobs: z.record(z.string(), jobSnapshot),
})
type Snapshot = z.output<typeof snapshot>

export interface BotEvents {
  change(listener: (bot: BotSummary) => void): Dispose
  remove(listener: (id: string) => void): Dispose
}

const snapshotOf = (bot: BotSummary, step: number): Snapshot => ({
  status: bot.status,
  hold: bot.hold ?? null,
  steps: Math.floor(bot.spent / step),
  jobs: Object.fromEntries(
    bot.jobs.map(job => [job.id, { title: job.title, status: job.status, ran: Math.max(0, ...job.runs.map(run => run.at)), ...(job.ask && { question: job.ask.question }) }]),
  ),
})

const holdText = (hold: string | null) => (hold === 'paused' ? 'was paused' : hold === 'limit' ? 'reached its spending limit' : 'can work again')

const jobChanges = (bot: BotSummary, before: Snapshot['jobs'], name: string) => {
  const lines: string[] = []
  for (const job of bot.jobs) {
    const old = before[job.id]
    if (!old) {
      lines.push(`${name} has a new job “${job.title}”`)
      continue
    }
    for (const run of job.runs.filter(run => run.at > old.ran)) lines.push(`${name} ran “${job.title}”: ${run.outcome}${run.summary ? `, ${run.summary}` : ''}`)
    if (job.ask && job.ask.question !== old.question) lines.push(`“${job.title}” needs the user: ${job.ask.question}`)
    else if (job.status !== old.status && job.status !== 'needs') lines.push(`“${job.title}” is now ${job.status}`)
  }
  const kept = new Set(bot.jobs.map(job => job.id))
  for (const [id, old] of Object.entries(before)) if (!kept.has(id)) lines.push(`${name} no longer has the job “${old.title}”`)
  return lines
}

const diff = (bot: BotSummary, before: Snapshot, now: Snapshot, { follow, spend_step }: Input) => {
  const name = botName(bot)
  const wants = new Set(follow)
  const lines = [
    wants.has('status') && now.status !== before.status && `${name} is now ${now.status}`,
    wants.has('hold') && now.hold !== before.hold && `${name} ${holdText(now.hold)}`,
    wants.has('spend') && now.steps > before.steps && `${name} has spent ${dollars(now.steps * spend_step)} this month`,
  ].filter(line => typeof line === 'string')
  return wants.has('jobs') ? [...lines, ...jobChanges(bot, before.jobs, name)] : lines
}

const follow = (found: Bots, events: BotEvents, options: Input, context: KindContext) => {
  const saved = snapshot.safeParse(context.state)
  let known = saved.success ? saved.data : undefined
  let name = options.bot
  const outOfReach = () => messageProblem(found.get(context.subject), found.get(options.bot))
  const update = (bot: BotSummary) => {
    name = botName(bot)
    const now = snapshotOf(bot, options.spend_step)
    if (Bun.deepEquals(now, known)) return
    const lines = known ? diff(bot, known, now, options) : []
    known = now
    context.save(now)
    const problem = outOfReach()
    if (problem) return context.fail(new Error(problem))
    for (const line of lines) context.emit({ at: Date.now(), from: name, summary: oneLine(line, 200) })
  }
  const gone = (id: string) => {
    if (id !== options.bot) return
    context.emit({ at: Date.now(), from: name, summary: `${name} was removed` })
    context.finish()
  }
  const current = found.get(options.bot)
  if (!current) throw new Error(`No bot ${options.bot}`)
  const problem = outOfReach()
  if (problem) throw new Error(problem)
  update(current)
  return joinDisposers(
    events.change(bot => {
      if (bot.id === options.bot) update(bot)
    }),
    events.remove(gone),
  )
}

export const botStateKind = (found: Bots, events: BotEvents): Kind<typeof input> => ({
  name: 'bot-state',
  label: 'Bot',
  description: "Reports changes to another bot's status, hold, jobs or spending",
  input,
  describe: ({ bot }) => botName(found.get(bot) ?? { name: bot }),
  start(options, context) {
    return { stop: follow(found, events, options, context) }
  },
})
