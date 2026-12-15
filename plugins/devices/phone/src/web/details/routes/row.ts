import type { Diagnosis, RouteEntry, RouteKind } from '@sand/devices-contract'
import type { Glyph } from '../../shared/parts'
import { msWords, routeAddress } from '../../status/words'

export const routeIcons: Record<RouteKind, Glyph> = { local: 'laptop', lan: 'wifi', tailscale: 'globe', via: 'via' }

const latencyOf = (diagnosis: Diagnosis | undefined, key: string) => {
  const status = diagnosis?.status
  if (status?.phase === 'connected' && status.route.key === key) return status.latency
  return diagnosis?.attempts.findLast(attempt => attempt.route.key === key && attempt.result === 'ok')?.ms
}

const inUse = (entry: RouteEntry, diagnosis: Diagnosis | undefined) => {
  const status = diagnosis?.status
  return status?.phase === 'connected' && status.route.key === entry.route.key
}

export const detailOf = (entry: RouteEntry, diagnosis: Diagnosis | undefined) => {
  if (entry.blocked === 'disabled') return 'Off'
  if (entry.blocked === 'blocked-https') return 'Blocked on secure pages'
  return [inUse(entry, diagnosis) && 'In use', routeAddress(entry.route), msWords(latencyOf(diagnosis, entry.route.key))].filter(Boolean).join(' · ') || ' '
}
