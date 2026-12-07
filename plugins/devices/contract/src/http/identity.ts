import { isRecord } from '@sand/util'
import type { PcIdentity } from '../records'

export interface IdentityReply extends PcIdentity {
  nonce: string
  signature: string
  signedSocket?: boolean
  appProtocol?: number
}

export interface Resume {
  nonce: string
  expires: number
}

export interface TicketBody {
  publicKey: string
  nonce: string
  signature: string
}

export interface TicketGrant {
  ticket: string
  expires: number
}

export type TicketRefusalReason = 'removed' | 'unknown' | 'nonce'

export interface TicketRefusal {
  reason: TicketRefusalReason
  at?: number
  by?: string
}

const REFUSAL_REASONS: readonly string[] = ['removed', 'unknown', 'nonce']

export function isTicketGrant(value: unknown): value is TicketGrant {
  return isRecord(value) && typeof value.ticket === 'string' && typeof value.expires === 'number'
}

export function isTicketRefusal(value: unknown): value is TicketRefusal {
  return isRecord(value) && typeof value.reason === 'string' && REFUSAL_REASONS.includes(value.reason)
}

export function identityOf({ id, name, platform, publicKey, build }: IdentityReply): PcIdentity {
  return { id, name, platform, publicKey, ...(build && { build }) }
}
