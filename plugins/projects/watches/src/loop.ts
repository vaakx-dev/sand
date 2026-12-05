import { failure } from '@sand/orchestrator/contract'
import type { Pace, Watches } from '@sand/watches/contract'
import type { ProjectWatchOptions } from './contract'
import { OWNER } from './view'

interface Wanted {
  subject: string
  kind: string
  input: Record<string, unknown>
}

const STATE_KINDS = new Set(['bot-state', 'project-state'])

const DEFAULT_COOLDOWN_MINUTES = 15

const SELF_WATCH = "A project agent can't watch its own state: each wake would change it and wake it again"

const MUTUAL_WATCH = "That agent already watches this one's state, so watching it back would wake both in a loop"

const targetOf = (input: Record<string, unknown>) => {
  if (typeof input.agentId === 'string') return input.agentId
  if (typeof input.agent === 'string') return input.agent
  if (typeof input.bot === 'string') return input.bot
  return undefined
}

const watchesBack = (watches: Watches, followed: string, subject: string) =>
  watches.list(OWNER, followed).some(watch => STATE_KINDS.has(watch.kind) && targetOf(watch.input) === subject)

const checkLoop = (watches: Watches, { subject, kind, input }: Wanted) => {
  if (!STATE_KINDS.has(kind)) return
  const target = targetOf(input)
  if (!target) return
  if (target === subject) throw failure('invalid_request', SELF_WATCH)
  if (watchesBack(watches, target, subject)) throw failure('invalid_request', MUTUAL_WATCH)
}

const paceOf = (kind: string, { cooldown_minutes, max_wakes_per_hour }: ProjectWatchOptions): Pace | undefined => {
  const cooldown = cooldown_minutes ?? (STATE_KINDS.has(kind) ? DEFAULT_COOLDOWN_MINUTES : undefined)
  if (!cooldown && !max_wakes_per_hour) return undefined
  return {
    ...(cooldown && { cooldownMinutes: cooldown }),
    ...(max_wakes_per_hour && { wakesPerHour: max_wakes_per_hour }),
  }
}

export { checkLoop, paceOf }
