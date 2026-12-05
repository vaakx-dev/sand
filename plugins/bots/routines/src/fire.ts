import { notificationText, type Session } from '@sand/chats/contract'
import { botName, type BotSummary, type Job, runPrompt } from '@sand/bots/contract'
import type { Moment, MomentKind } from '@sand/devices-notify/contract'
import type { Fire, Handler } from '@sand/schedules/contract'
import type { Turns } from '@sand/turns-contract/contract'
import type { Checked } from './check'
import type { Routine } from './contract'
import { routineOf } from './routines'

const guide = (fire: Fire) =>
  `Do what these instructions say.${fire.late ? ' It is late, so say so.' : ''} The user may be away, so write your reply for them to read later.`

const jobLine = (job: Job | undefined) => (job ? [runPrompt(job)] : [])

const WITHDRAWN = 'It was taken out of the queue before it ran'

const checkLines = (command: string | undefined, checked: Checked | undefined) => {
  switch (checked?.kind) {
    case 'found':
      return [`<check>\n${checked.output}\n</check>`]
    case 'unvetted':
      return [`First run the check \`${command}\` with your shell tool. If it fails or prints nothing, stop without a reply.`]
    default:
      return []
  }
}

const promptOf = (routine: Routine, fire: Fire, job: Job | undefined, checked: Checked | undefined) =>
  notificationText({
    from: 'routine',
    id: routine.id,
    kind: routine.when.kind === 'cron' ? 'routine' : 'reminder',
    label: routine.name,
    status: fire.late ? 'late' : 'due',
    at: fire.due,
    result: [guide(fire), ...jobLine(job), ...checkLines(routine.check, checked), `<instructions>\n${routine.instructions}\n</instructions>`].join('\n\n'),
  })

const moments: Partial<Record<string, MomentKind>> = { completed: 'routine', failed: 'failed', lost: 'failed' }

const skipReason = (bot: BotSummary | undefined, job: Job | undefined) => {
  if (!bot) return 'Its bot is gone'
  if (bot.hold === 'paused') return `${botName(bot)} is paused`
  if (job?.paused) return `The job “${job.title}” is paused`
  return undefined
}

const checkLimit = (bot: BotSummary | undefined) => {
  if (bot?.hold === 'limit') throw new Error(`${botName(bot)} is at its limit`)
}

const interrupted = (bot: BotSummary | undefined) => {
  checkLimit(bot)
  const skipped = skipReason(bot, undefined)
  return skipped ? { skipped } : undefined
}

export interface Firing {
  turns: Turns
  chat(bot: string): Session | undefined
  bot(id: string): BotSummary | undefined
  job(id: string): Job | undefined
  check(bot: string, command: string, signal: AbortSignal): Promise<Checked>
  lastSaid(bot: string): string
  tell(bot: string, moment: Moment): void
}

export const fireRoutine =
  ({ turns, chat, bot, job, check, lastSaid, tell }: Firing): Handler =>
  async (schedule, fire, signal) => {
    const routine = routineOf(schedule)
    const owned = routine.job ? job(routine.job) : undefined
    const owner = bot(routine.bot)
    const session = chat(routine.bot)
    const skipped = skipReason(owner, owned)
    if (skipped || !session) return { skipped: skipped ?? 'Its bot has no chat' }
    checkLimit(owner)
    const checked = routine.check ? await check(routine.bot, routine.check, signal) : undefined
    if (checked?.kind === 'quiet') return { skipped: checked.reason }
    const prompt = promptOf(routine, fire, owned, checked)
    const sent = await turns.send(session, { prompt, origin: 'routine', priority: 'routine', fresh: routine.fresh, label: routine.name, clientRequestId: fire.key })
    const turn = await turns.follow(session, sent, signal)
    if (!turn) return { skipped: WITHDRAWN }
    if (turn.status === 'interrupted') return interrupted(bot(routine.bot))
    const kind = moments[turn.status]
    if (!kind) return
    if (kind !== 'failed') return tell(routine.bot, { kind, title: routine.name, text: lastSaid(routine.bot) })
    if (fire.final) tell(routine.bot, { kind, title: routine.name, text: turn.error ?? '' })
    throw new Error(turn.error ?? 'The turn failed')
  }
