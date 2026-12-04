import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import type { UnavailablePc } from '../connection/unavailable'
import type { PeerView } from '../peers'
import { viaMethods } from '../via'

export type RelayOutcome<T> = { ok: true; value: T } | { ok: false; unavailable: UnavailablePc }

export interface RelayHead {
  status: number
  headers: Record<string, string>
  streamed: boolean
}

export type RelayChunk = { stream: string; data: string } | { stream: string; done: true } | { stream: string; error: string }

const pc = schema(z => z.string().min(1))
const stream = schema(z => z.string().min(1))
const timeout = schema(z => z.number().int().positive().optional())

export const peersState = request('peers.state', { input: z => z.object({}), output: type<PeerView[]>(), callers: 'runtime' })
export const peersListen = request('peers.listen', { input: z => z.object({ events: z.array(z.string().min(1)) }), output: type<void>(), callers: 'runtime' })
export const peersRetry = request('peers.retry', { input: z => z.object({ pc: pc(z).optional() }), output: type<void>(), callers: 'runtime' })

export const peersRelay = request('peers.relay', {
  input: z => z.object({ pc: pc(z), request: z.string().min(1), input: z.unknown(), timeout: timeout(z) }),
  output: type<RelayOutcome<unknown>>(),
  callers: 'runtime',
})

export const peersRelayFetch = request('peers.relayFetch', {
  input: z => z.object({
    pc: pc(z),
    stream: stream(z),
    path: z.string().startsWith('/'),
    method: z.enum(viaMethods),
    headers: z.record(z.string(), z.string()),
    body: z.object({ data: z.string(), encoding: z.enum(['utf8', 'base64']) }).optional(),
    timeout: timeout(z),
  }),
  output: type<RelayOutcome<RelayHead>>(),
  callers: 'runtime',
})

export const peersRelayCancel = request('peers.relayCancel', { input: z => z.object({ stream: stream(z) }), output: type<void>(), callers: 'runtime' })

export const peersOpened = wireEvent<string>('peers.opened')
export const peersEvent = wireEvent<{ pc: string; name: string; payload: unknown }>('peers.event')
export const peersChunk = wireEvent<RelayChunk>('peers.chunk')
