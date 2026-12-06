import { localInstant, systemZone, type When } from '@sand/schedules/contract'
import type { ScheduleAddRoutineInput } from './contract'

function zoneOf(when: When) {
  return when.kind === 'cron' ? when.zone : systemZone()
}

function timeIn(instant: number, zone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(instant)
}

function timingText(when: When) {
  if (when.kind === 'once') return `once, at ${timeIn(when.at, systemZone())}`
  return `repeats on cron ${when.cron} (${when.zone})`
}

function whenOf({ at, in_minutes, repeat, zone = systemZone() }: Pick<ScheduleAddRoutineInput, 'at' | 'in_minutes' | 'repeat' | 'zone'>): When {
  const count = [at, in_minutes, repeat].filter(value => value !== undefined).length
  if (count !== 1) throw new Error('Give exactly one of at, in_minutes or repeat')
  if (repeat !== undefined) return { kind: 'cron', cron: repeat, zone }
  if (in_minutes !== undefined) return { kind: 'once', at: Date.now() + in_minutes * 60_000 }
  return { kind: 'once', at: localInstant(at ?? '', zone) }
}

export { timeIn, timingText, whenOf, zoneOf }
