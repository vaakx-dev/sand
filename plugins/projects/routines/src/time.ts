import { localInstant, systemZone, type When } from '@sand/schedules/contract'
import type { NewProjectRoutine } from './contract'

const MINUTE_MS = 60_000

const whenOf = ({ at, in_minutes, repeat, zone = systemZone() }: Pick<NewProjectRoutine, 'at' | 'in_minutes' | 'repeat' | 'zone'>): When => {
  const given = [at, in_minutes, repeat].filter(value => value !== undefined).length
  if (given !== 1) throw new Error('Give exactly one of at, in_minutes or repeat')
  if (repeat !== undefined) return { kind: 'cron', cron: repeat, zone }
  if (in_minutes !== undefined) return { kind: 'once', at: Date.now() + in_minutes * MINUTE_MS }
  return { kind: 'once', at: localInstant(at ?? '', zone) }
}

export { whenOf }
