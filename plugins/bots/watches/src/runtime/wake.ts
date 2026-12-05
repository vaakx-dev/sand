import { botName, type Bots, type BotHold, type Job } from '@sand/bots/contract'
import type { Session } from '@sand/chats/contract'
import type { TurnInfo, Turns } from '@sand/turns-contract/contract'
import type { Handled, Handler, Watch } from '@sand/watches/contract'
import { wakePrompt } from './prompt'
import { contentOf } from './view'

export interface Waking {
  turns: Turns
  bots: Bots
  chat(bot: string): Session | undefined
}

const HOLDS: Record<BotHold, string> = { paused: 'is paused', limit: 'is at its limit' }

const FAILED = 'The wake failed'

const waitReason = (bots: Bots, watch: Watch, job: Job | undefined) => {
  const bot = bots.get(watch.subject)
  if (bot?.hold) return `Waiting: ${botName(bot)} ${HOLDS[bot.hold]}`
  if (job?.paused) return `Waiting: the job “${job.title}” is paused`
  return undefined
}

const handledOf = (turn: TurnInfo | undefined, waiting: () => string | undefined): Handled => {
  switch (turn?.status) {
    case undefined:
    case 'completed':
      return 'done'
    case 'failed':
    case 'lost':
      throw new Error(turn.error ?? FAILED)
    case 'interrupted': {
      const reason = waiting()
      if (reason) throw new Error(reason)
      return 'kept'
    }
    default:
      return 'kept'
  }
}

export const wakeBot =
  ({ turns, bots, chat }: Waking): Handler =>
  async (watch, changes, signal) => {
    const { job, fresh } = contentOf(watch)
    const jobNow = () => (job ? bots.jobs.get(job) : undefined)
    const waiting = () => waitReason(bots, watch, jobNow())
    const reason = waiting()
    if (reason) throw new Error(reason)
    const session = chat(watch.subject)
    if (!session) return 'done'
    const clientRequestId = `watch:${watch.id}:${Bun.randomUUIDv7()}`
    const sent = await turns.send(session, { prompt: wakePrompt(watch, changes, jobNow()), origin: 'wake', priority: 'watch', fresh, label: watch.label, clientRequestId })
    return handledOf(await turns.follow(session, sent, signal), waiting)
  }
