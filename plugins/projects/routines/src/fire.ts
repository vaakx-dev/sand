import { notificationText, type Session } from '@sand/chats/contract'
import type { Moment, MomentKind } from '@sand/devices-notify/contract'
import type { ProjectAgent, ProjectAgentSummary, ProjectJob } from '@sand/projects/contract'
import type { Fire, Handler } from '@sand/schedules/contract'
import type { Turns } from '@sand/turns-contract/contract'
import type { Checked } from './check'
import type { ProjectRoutine } from './contract'
import { routineOf } from './routines'

interface Firing {
  turns: Turns
  chat(agentId: string): Session | undefined
  agent(agentId: string): ProjectAgent | undefined
  summary(agentId: string): ProjectAgentSummary | undefined
  job(agentId: string, jobId: string): ProjectJob | undefined
  check(agentId: string, command: string, signal: AbortSignal): Promise<Checked>
  lastSaid(agentId: string): string
  tell(agentId: string, moment: Moment): void
}

const WITHDRAWN = 'It was taken out of the queue before it ran'

const MOMENTS: Partial<Record<string, MomentKind>> = { completed: 'routine', failed: 'failed', lost: 'failed' }

const guide = (fire: Fire, role: ProjectAgent['role']) => {
  const lateNote = fire.late ? ' It is late, so say so.' : ''
  const audience = role === 'team' ? 'Report findings or blockers to your Project Lead if action is needed.' : 'The user may be away, so write your reply for them to read later.'
  return `Do what these instructions say.${lateNote} ${audience}`
}

const jobLines = (job: ProjectJob | undefined) => (job ? [`This run is for your job "${job.title}" (job ${job.id}).${job.goal ? ` Goal: ${job.goal}` : ''}`] : [])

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

const promptOf = (routine: ProjectRoutine, role: ProjectAgent['role'], fire: Fire, job: ProjectJob | undefined, checked: Checked | undefined) =>
  notificationText({
    from: 'routine',
    id: routine.id,
    kind: routine.when.kind === 'cron' ? 'routine' : 'reminder',
    label: routine.name,
    status: fire.late ? 'late' : 'due',
    at: fire.due,
    result: [guide(fire, role), ...jobLines(job), ...checkLines(routine.check, checked), `<instructions>\n${routine.instructions}\n</instructions>`].join('\n\n'),
  })

const skipReason = (agent: ProjectAgent | undefined, summary: ProjectAgentSummary | undefined, job: ProjectJob | undefined) => {
  if (!agent) return 'Its project agent is gone'
  if (agent.paused || summary?.hold === 'paused') return `${agent.name} is paused`
  if (job?.paused) return `The job "${job.title}" is paused`
  if (job?.done) return `The job "${job.title}" is already done`
  return undefined
}

const checkLimit = (agent: ProjectAgent | undefined, summary: ProjectAgentSummary | undefined) => {
  if (summary?.hold === 'limit') throw new Error(`${agent?.name ?? 'Project agent'} is at its limit`)
}

const interrupted = (agent: ProjectAgent | undefined, summary: ProjectAgentSummary | undefined) => {
  checkLimit(agent, summary)
  const skipped = skipReason(agent, summary, undefined)
  return skipped ? { skipped } : undefined
}

const fireProjectRoutine =
  ({ turns, chat, agent, summary, job, check, lastSaid, tell }: Firing): Handler =>
  async (schedule, fire, signal) => {
    const routine = routineOf(schedule)
    const owned = routine.job ? job(routine.agentId, routine.job) : undefined
    const ownerAgent = agent(routine.agentId)
    const ownerSummary = summary(routine.agentId)
    const session = chat(routine.agentId)
    const skipped = skipReason(ownerAgent, ownerSummary, owned)
    if (skipped || !session || !ownerAgent) return { skipped: skipped ?? 'Its project agent has no chat' }
    checkLimit(ownerAgent, ownerSummary)
    const checked = routine.check ? await check(routine.agentId, routine.check, signal) : undefined
    if (checked?.kind === 'quiet') return { skipped: checked.reason }
    const prompt = promptOf(routine, ownerAgent.role, fire, owned, checked)
    const sent = await turns.send(session, {
      prompt,
      origin: 'routine',
      priority: 'routine',
      fresh: routine.fresh,
      label: routine.name,
      clientRequestId: fire.key,
    })
    const turn = await turns.follow(session, sent, signal)
    if (!turn) return { skipped: WITHDRAWN }
    if (turn.status === 'interrupted') return interrupted(agent(routine.agentId), summary(routine.agentId))
    const kind = MOMENTS[turn.status]
    if (!kind) return
    if (kind !== 'failed') {
      if (ownerAgent.role !== 'team') tell(routine.agentId, { kind, title: routine.name, text: lastSaid(routine.agentId) })
      return
    }
    if (fire.final) tell(routine.agentId, { kind, title: routine.name, text: turn.error ?? '' })
    throw new Error(turn.error ?? 'The turn failed')
  }

export { fireProjectRoutine, type Firing }
