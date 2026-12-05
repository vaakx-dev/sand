import { failure } from '@sand/orchestrator/contract'
import type { Pace, Watches } from '@sand/watches/contract'
import type { WatchOptions } from '../contract'
import { owner } from './view'

interface Wanted {
  subject: string
  kind: string
  input: Record<string, unknown>
}

const BOT_STATE = 'bot-state'

const DEFAULT_COOLDOWN_MINUTES: Partial<Record<string, number>> = { [BOT_STATE]: 15 }

const MUTUAL_WATCH = "That bot already watches this one's state, so watching it back would wake both in a loop"

const watchesBack = (watches: Watches, followed: string, subject: string) =>
  watches.list(owner, followed).some(watch => watch.kind === BOT_STATE && watch.input.bot === subject)

const checkLoop = (watches: Watches, { subject, kind, input }: Wanted) => {
  if (kind === BOT_STATE && typeof input.bot === 'string' && watchesBack(watches, input.bot, subject)) throw failure('invalid_request', MUTUAL_WATCH)
}

const paceOf = (kind: string, { cooldown_minutes = DEFAULT_COOLDOWN_MINUTES[kind], max_wakes_per_hour }: WatchOptions): Pace | undefined =>
  cooldown_minutes || max_wakes_per_hour
    ? { ...(cooldown_minutes && { cooldownMinutes: cooldown_minutes }), ...(max_wakes_per_hour && { wakesPerHour: max_wakes_per_hour }) }
    : undefined

export { checkLoop, paceOf }
