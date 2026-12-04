import type { z } from 'zod'
import type { DeviceRecord } from '../records'
import type { joinOutcomeSchema, joinRequestSchema, pairSettledSchema } from '../schemas'
import type { ShareLink } from './links'

export type JoinOutcome = z.infer<ReturnType<typeof joinOutcomeSchema>>

export type JoinRequest = z.infer<ReturnType<typeof joinRequestSchema>>

export type PairSettled = z.infer<ReturnType<typeof pairSettledSchema>>

export interface PairJoined {
  token: string
  device: DeviceRecord
}

export interface OutgoingJoin {
  id: string
  pc: string
  name: string
  code: string
  url: string
  expires: number
}

export type OutgoingOutcome = JoinOutcome | 'failed' | 'cancelled'

export interface PairJoinResult {
  id: string
  pc: string
  outcome: OutgoingOutcome
  error?: string
}

export interface AgentPairing {
  device: DeviceRecord
  token: string
  links: ShareLink[]
}
