import type { Pace } from './contract'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS

const cooledAt = ({ cooldownMinutes }: Pace, wakes: number[]) => {
  const last = wakes.at(-1)
  return cooldownMinutes && last !== undefined ? last + cooldownMinutes * MINUTE_MS : 0
}

const cappedAt = ({ wakesPerHour }: Pace, wakes: number[]) => {
  const oldest = wakesPerHour ? wakes.at(-wakesPerHour) : undefined
  return oldest === undefined ? 0 : oldest + HOUR_MS
}

export const nextWakeAt = (pace: Pace = {}, wakes: number[]) => Math.max(cooledAt(pace, wakes), cappedAt(pace, wakes))

export const woke = (pace: Pace = {}, wakes: number[], at: number) => [...wakes, at].slice(-(pace.wakesPerHour ?? 1))
