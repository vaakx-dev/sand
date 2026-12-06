import { helloField, request, schema, type, wireEvent } from '@sand/host-hub/contract'
import type { DeviceRecord } from '../records'
import { agentAccessSchema } from '../schemas'
import type { PairLink } from './links'
import type { AgentPairing, JoinRequest, OutgoingJoin, PairJoined, PairJoinResult, PairSettled } from './types'

const target = schema(z => ({ id: z.string().min(1), pc: z.string().min(1).optional() }))

export const pairLink = request('pair.link', { input: z => z.object({ kind: z.enum(['device', 'pc']) }), output: type<PairLink>() })
export const pairCancel = request('pair.cancel', { input: z => z.object({ token: z.string().min(1) }), output: type<void>() })
export const pairHandoff = request('pair.handoff', { input: z => z.object({}), output: type<PairLink>() })
export const pairAgent = request('pair.agent', {
  input: z => z.object({ name: z.string().trim().min(1).max(80), access: agentAccessSchema(z) }),
  output: type<AgentPairing>(),
})

export const pairRequests = request('pair.requests', { input: z => z.object({}), output: type<JoinRequest[]>() })
export const helloPairRequests = helloField<JoinRequest[]>('pairRequests')
export const pairApprove = request('pair.approve', { input: z => z.object(target(z)), output: type<DeviceRecord>() })
export const pairDeny = request('pair.deny', { input: z => z.object(target(z)), output: type<void>() })

export const pairJoin = request('pair.join', {
  input: z => z.object({ url: z.string().min(1), pc: z.string().min(1).optional() }),
  output: type<OutgoingJoin>(),
})
export const pairJoins = request('pair.joins', { input: z => z.object({}), output: type<OutgoingJoin[]>() })
export const pairCancelJoin = request('pair.cancelJoin', { input: z => z.object({ id: z.string().min(1) }), output: type<void>() })

export const pairJoined = wireEvent<PairJoined>('pair.joined')
export const pairRequested = wireEvent<JoinRequest>('pair.requested')
export const pairSettled = wireEvent<PairSettled>('pair.settled')
export const pairJoinResult = wireEvent<PairJoinResult>('pair.joinResult')
