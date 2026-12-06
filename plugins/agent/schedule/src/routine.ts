import type { AgentSummary } from '@sand/agents/contract'
import { notificationText, type Session } from '@sand/chats/contract'
import type { Moment, MomentKind } from '@sand/devices-notify/contract'
import type { Fire, Handler, Schedule } from '@sand/schedules/contract'
import type { Turns } from '@sand/turns-contract/contract'
import { z } from 'zod'
import type { Checked } from './check'
import type { RoutineScheduleItem } from './contract'

interface RoutineFiring {
  turns: Turns
  chat(agentId: string): Session | undefined
  agent(agentId: string): AgentSummary | undefined
  check(agentId: string, command: string, signal: AbortSignal): Promise<Checked>
  tell(agent: AgentSummary, moment: Moment): void
}

const ROUTINE_OWNER = 'agent-routines'
const WITHDRAWN = 'It was taken out of the queue before it ran'
const MOMENTS: Partial<Record<string, MomentKind>> = { completed: 'routine', failed: 'failed', lost: 'failed' }

const routineDataSchema = z.object({
  name: z.string(),
  instructions: z.string(),
  check: z.string().optional(),
  fresh: z.boolean().optional(),
})

function routineItemOf(schedule: Schedule): RoutineScheduleItem {
  const { id, subject, when, missed, paused, next, last, created } = schedule
  const data = routineDataSchema.parse(schedule.data)
  return {
    kind: 'routine',
    id,
    agentId: subject,
    ...data,
    when,
    missed,
    paused,
    created,
    ...(next !== undefined && { next }),
    ...(last && { last }),
  }
}

function guideText(fire: Fire) {
  const late = fire.late ? ' It is late, so say so.' : ''
  return `Do what these instructions say.${late} The user may be away, so write your reply for them to read later.`
}

function checkLines(command: string | undefined, checked: Checked | undefined) {
  switch (checked?.kind) {
    case 'found':
      return [`<check>\n${checked.output}\n</check>`]
    case 'unvetted':
      return [`First run the check \`${command}\` with your shell tool. If it fails or prints nothing, stop without a reply.`]
    default:
      return []
  }
}

function routinePrompt(routine: RoutineScheduleItem, fire: Fire, checked: Checked | undefined) {
  return notificationText({
    from: 'routine',
    id: routine.id,
    kind: routine.when.kind === 'cron' ? 'routine' : 'reminder',
    label: routine.name,
    status: fire.late ? 'late' : 'due',
    at: fire.due,
    result: [
      guideText(fire),
      ...checkLines(routine.check, checked),
      `<instructions>\n${routine.instructions}\n</instructions>`,
    ].join('\n\n'),
  })
}

function skipReason(owner: AgentSummary | undefined) {
  if (!owner) return 'Its agent is gone'
  if (owner.paused || owner.hold === 'paused') return `${owner.name} is paused`
  return undefined
}

function checkLimit(owner: AgentSummary | undefined) {
  if (owner?.hold === 'limit') throw new Error(`${owner.name} is at its limit`)
}

function interruptedResult(owner: AgentSummary | undefined) {
  checkLimit(owner)
  const skipped = skipReason(owner)
  return skipped ? { skipped } : undefined
}

function fireRoutine({ turns, chat, agent, check, tell }: RoutineFiring): Handler {
  return async (schedule, fire, signal) => {
    const routine = routineItemOf(schedule)
    const owner = agent(routine.agentId)
    const session = chat(routine.agentId)
    const skipped = skipReason(owner)
    if (skipped || !session || !owner) return { skipped: skipped ?? 'Its agent has no chat' }
    checkLimit(owner)
    const checked = routine.check ? await check(routine.agentId, routine.check, signal) : undefined
    if (checked?.kind === 'quiet') return { skipped: checked.reason }
    const prompt = routinePrompt(routine, fire, checked)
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
    if (turn.status === 'interrupted') return interruptedResult(agent(routine.agentId))
    const kind = MOMENTS[turn.status]
    if (!kind) return
    if (kind !== 'failed') {
      tell(owner, { kind, title: routine.name, text: agent(routine.agentId)?.last?.text ?? '' })
      return
    }
    if (fire.final) tell(owner, { kind, title: routine.name, text: turn.error ?? '' })
    throw new Error(turn.error ?? 'The turn failed')
  }
}

export { ROUTINE_OWNER, fireRoutine, routineItemOf, type RoutineFiring }
