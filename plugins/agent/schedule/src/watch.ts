import type { AgentSummary } from '@sand/agents/contract'
import { notificationText, type Session } from '@sand/chats/contract'
import { failure } from '@sand/orchestrator/contract'
import type { TurnInfo, Turns } from '@sand/turns-contract/contract'
import { timestamp } from '@sand/util'
import type { Change, Filter, Handled, Handler, Kind, Pace, Watch, Watches } from '@sand/watches/contract'
import { z } from 'zod'
import type { ScheduleAddWatchInput, WatchScheduleItem } from './contract'

interface WatchWaking {
  turns: Turns
  agent(agentId: string): AgentSummary | undefined
  chat(agentId: string): Session | undefined
  isPaused(watchId: string): boolean
}

interface LoopCheck {
  subject: string
  watchKind: string
  input: Record<string, unknown>
}

const WATCH_OWNER = 'agent-watches'
const BOT_STATE = 'bot-state'
const FAILED = 'The wake failed'
const SELF_WATCH = "An agent can't watch its own state: each wake would change it and wake it again"
const MUTUAL_WATCH = "That agent already watches this one's state, so watching it back would wake both in a loop"
const DEFAULT_COOLDOWN_MINUTES: Partial<Record<string, number>> = { [BOT_STATE]: 15 }

const GUIDE = [
  'Look into what changed, as far as you need to understand it.',
  'If the user needs to know or act, say so plainly at the top of your reply. If not, reply in one line.',
].join('\n')

const watchDataSchema = z.object({
  instructions: z.string(),
  fresh: z.boolean().optional(),
})

function watchDataOf(watch: Watch) {
  return watchDataSchema.parse(watch.data)
}

function filterOf({ include, exclude }: Pick<ScheduleAddWatchInput, 'include' | 'exclude'>): Filter | undefined {
  if (!include && !exclude) return undefined
  return { ...(include && { include }), ...(exclude && { exclude }) }
}

function paceOf(
  watchKind: string,
  { cooldown_minutes = DEFAULT_COOLDOWN_MINUTES[watchKind], max_wakes_per_hour }: Pick<ScheduleAddWatchInput, 'cooldown_minutes' | 'max_wakes_per_hour'>,
): Pace | undefined {
  if (!cooldown_minutes && !max_wakes_per_hour) return undefined
  return {
    ...(cooldown_minutes && { cooldownMinutes: cooldown_minutes }),
    ...(max_wakes_per_hour && { wakesPerHour: max_wakes_per_hour }),
  }
}

function checkWatchLoop(watches: Watches, { subject, watchKind, input }: LoopCheck) {
  if (watchKind !== BOT_STATE) return
  if (input.bot === subject) throw failure('invalid_request', SELF_WATCH)
  if (typeof input.bot !== 'string') return
  const mutual = watches.list(WATCH_OWNER, input.bot).some(watch => watch.kind === BOT_STATE && watch.input.bot === subject)
  if (mutual) throw failure('invalid_request', MUTUAL_WATCH)
}

function watchItemOf(watch: Watch, kinds: Kind[], paused: boolean): WatchScheduleItem {
  const { id, subject, label, kind, target, filter, pace, info, created, changed, error } = watch
  return {
    kind: 'watch',
    id,
    agentId: subject,
    name: label,
    watchKind: kind,
    watchKindLabel: kinds.find(found => found.name === kind)?.label ?? kind,
    target,
    paused,
    created,
    ...watchDataOf(watch),
    ...(filter && { filter }),
    ...(pace && { pace }),
    ...(info && { info }),
    ...(changed !== undefined && { changed }),
    ...(error && { error }),
  }
}

function changeText({ at, from, summary, detail }: Change) {
  return [`${timestamp(at)} ${from}: ${summary}`, ...(detail ? [detail] : [])].join('\n')
}

function wakePrompt(watch: Watch, changes: Change[]) {
  return notificationText({
    from: 'watch',
    id: watch.id,
    kind: watch.kind,
    label: watch.label,
    status: 'changed',
    at: Math.max(...changes.map(change => change.at)),
    result: [...changes.map(changeText), `<instructions>\n${watchDataOf(watch).instructions}\n</instructions>`, GUIDE].join('\n\n'),
  })
}

function waitReason(owner: AgentSummary | undefined) {
  if (!owner) return undefined
  if (owner.paused || owner.hold === 'paused') return `Waiting: ${owner.name} is paused`
  if (owner.hold === 'limit') return `Waiting: ${owner.name} is at its limit`
  return undefined
}

function handledOf(turn: TurnInfo | undefined, waiting: () => string | undefined): Handled {
  if (!turn) {
    const reason = waiting()
    if (reason) throw new Error(reason)
    return 'kept'
  }
  switch (turn.status) {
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

function wakeAgent({ turns, agent, chat, isPaused }: WatchWaking): Handler {
  return async (watch, changes, signal) => {
    if (isPaused(watch.id)) return 'done'
    const waiting = () => waitReason(agent(watch.subject))
    const reason = waiting()
    if (reason) throw new Error(reason)
    const session = chat(watch.subject)
    if (!session) return 'done'
    const { fresh } = watchDataOf(watch)
    const clientRequestId = `watch:${watch.id}:${Bun.randomUUIDv7()}`
    const sent = await turns.send(session, {
      prompt: wakePrompt(watch, changes),
      origin: 'wake',
      priority: 'watch',
      fresh,
      label: watch.label,
      clientRequestId,
    })
    return handledOf(await turns.follow(session, sent, signal), waiting)
  }
}

export { WATCH_OWNER, checkWatchLoop, filterOf, paceOf, wakeAgent, wakePrompt, watchItemOf, type WatchWaking }
