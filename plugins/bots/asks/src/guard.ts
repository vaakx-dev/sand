import type { Link } from './contract'
import type { Store } from './store'

export type Stop = 'hops' | 'rounds' | 'rate' | 'expired'

export const MAX_HOPS = 3

export const MAX_ROUNDS = 2

const HOUR_MS = 3_600_000

export const breach = (store: Store, link: Link, perHour: number): Stop | undefined => {
  if (link.hop > MAX_HOPS) return 'hops'
  if (store.rounds(link, link.trace) >= MAX_ROUNDS) return 'rounds'
  if (store.since(link, link.created - HOUR_MS) >= perHour) return 'rate'
  return undefined
}
