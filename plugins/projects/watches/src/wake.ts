import type { Session } from '@sand/chats/contract'
import type { ProjectAgents, ProjectJob } from '@sand/projects/contract'
import type { TurnInfo, Turns } from '@sand/turns-contract/contract'
import type { Handled, Handler, Watch } from '@sand/watches/contract'
import { wakePrompt } from './prompt'
import { contentOf } from './view'

interface Waking {
  turns: Turns
  agents: ProjectAgents
  chat(agentId: string): Session | undefined
  paused(watchId: string): boolean
}

const FAILED = 'The wake failed'

const waitReason = (agents: ProjectAgents, watch: Watch, job: ProjectJob | undefined) => {
  if (agents.held(watch.subject)) {
    const summary = agents.summary(watch.subject)
    const name = summary?.name ?? watch.subject
    const reason = summary?.hold === 'limit' ? 'is at its limit' : 'is paused'
    return `Waiting: ${name} ${reason}`
  }
  if (job?.paused) return `Waiting: the job "${job.title}" is paused`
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

const wakeProjectAgent =
  ({ turns, agents, chat, paused }: Waking): Handler =>
  async (watch, changes, signal) => {
    if (paused(watch.id)) return 'done'
    const { job, fresh } = contentOf(watch)
    const jobNow = () => (job ? agents.jobs(watch.subject).find(found => found.id === job) : undefined)
    const waiting = () => waitReason(agents, watch, jobNow())
    const reason = waiting()
    if (reason) throw new Error(reason)
    const session = chat(watch.subject)
    if (!session) return 'done'
    const clientRequestId = `watch:${watch.id}:${Bun.randomUUIDv7()}`
    const sent = await turns.send(session, {
      prompt: wakePrompt(watch, changes, jobNow()),
      origin: 'wake',
      priority: 'watch',
      fresh,
      label: watch.label,
      clientRequestId,
    })
    return handledOf(await turns.follow(session, sent, signal), waiting)
  }

export { wakeProjectAgent, type Waking }
