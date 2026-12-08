import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import type { RelayChunk } from './runtime/peers'

export type ViaEncoding = 'utf8' | 'base64'

export interface ViaHead {
  status: number
  headers: Record<string, string>
  stream?: string
}

export interface ViaBody {
  data: string
  encoding: ViaEncoding
}

export type ViaFrame = { stream: string; data: string } | { stream: string; closed: string }

export const viaMethods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const

const pc = schema(z => z.string().min(1))
const stream = schema(z => z.string().min(1))

export const viaFetch = request('via.fetchHead', {
  input: z => z.object({
    pc: pc(z),
    path: z.string().startsWith('/'),
    method: z.enum(viaMethods).optional(),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.object({ data: z.string(), encoding: z.enum(['utf8', 'base64']) }).optional(),
    timeout: z.number().positive().optional(),
  }),
  output: type<ViaHead>(),
  callers: 'any',
})
export const viaOpen = request('via.open', { input: z => z.object({ pc: pc(z), ticket: z.string().min(1) }), output: type<{ stream: string }>(), callers: 'any' })
export const viaSend = request('via.send', { input: z => z.object({ stream: stream(z), data: z.string() }), output: type<void>(), callers: 'any' })
export const viaClose = request('via.close', { input: z => z.object({ stream: stream(z) }), output: type<void>(), callers: 'any' })

export const viaFrame = wireEvent<ViaFrame>('via.frame')
export const viaChunk = wireEvent<RelayChunk>('via.chunk')
