import { type Dispose, event, service, type StandardSchemaV1 } from 'drydock'
import { schema, type Zod } from './zod'
import { declareMethod } from './traffic'

export { createTraffic, measureResponse, methodName, type Traffic } from './traffic'
export { createOutbound, type Outbound, type Encoding } from './outbound'
export const wireGzip = 'sand-gzip-v1'
export const maxPayloadLength = 64 * 1024 * 1024

export { connectionLog, deviceHint, socketDiagnostics } from './diagnostics'
export { callerAllowed } from './callers'
export { createHandlers, type Handlers } from './handlers'
export { hashHelloTags, hashHelloValue, type HelloTags } from './hello'
export { parseInput, rejectedInput } from './input'
export { createRpcLink, parseServerMessage, type RpcLink, type RpcLinkOptions } from './rpc'
export { nothingAnswers, unanswered } from './unanswered'
export { pageZod, schema, type Zod } from './zod'

declare const phantom: unique symbol

type InferInput<S extends StandardSchemaV1> = NonNullable<S['~standard']['types']>['input']

export type CallerKind = 'pc' | 'phone' | 'browser' | 'cli' | 'agent' | 'runtime'

export type RequestCallers = 'user' | 'pc' | 'runtime' | 'any'

export type RequestPlace = 'home' | 'thread'

export interface Request<I, O> {
  readonly kind: 'request'
  readonly id: string
  readonly input: (zod: Zod) => StandardSchemaV1<I, unknown>
  readonly callers: RequestCallers
  readonly place: RequestPlace
  readonly waitMs?: number
  readonly [phantom]?: O
}

export interface RequestSpec<S extends StandardSchemaV1, O> {
  input: (zod: Zod) => S
  output: O
  callers?: RequestCallers
  place?: RequestPlace
  waitMs?: number
}

export interface WireEvent<P> {
  readonly kind: 'wireEvent'
  readonly id: string
  readonly [phantom]?: P
}

export interface HelloField<T> {
  readonly kind: 'helloField'
  readonly id: string
  readonly [phantom]?: T
}

export type InputOf<R> = R extends Request<infer I, any> ? I : never
export type OutputOf<R> = R extends Request<any, infer O> ? O : never
export type PayloadOf<E> = E extends WireEvent<infer P> ? P : never
export type ValueOf<F> = F extends HelloField<infer T> ? T : never

export const type = <T>() => undefined as unknown as T

export const request = <S extends StandardSchemaV1, O>(id: string, spec: RequestSpec<S, O>): Request<InferInput<S>, O> =>
  Object.freeze({ kind: 'request', id: declareMethod(id), input: schema(spec.input), callers: spec.callers ?? 'user', place: spec.place ?? 'home', ...(spec.waitMs && { waitMs: spec.waitMs }) })

export const wireEvent = <P>(id: string): WireEvent<P> => Object.freeze({ kind: 'wireEvent', id })

export const helloField = <T>(id: string): HelloField<T> => Object.freeze({ kind: 'helloField', id })

export interface Actor {
  id: string
}

export interface Caller {
  device: string
  kind: CallerKind
  actor?: Actor
}

export type RequestHandler<I, O> = (input: I, caller: Caller) => O | Promise<O>

export interface WireHost {
  handle<I, O>(request: Request<I, O>, handler: RequestHandler<I, O>): Dispose
  broadcast<P>(event: WireEvent<P>, payload: P): void
}

export type HelloValues = Record<string, unknown>

export interface Hello {
  tag: string
  tags?: Record<string, string>
  fresh: HelloValues
  shared?: HelloValues
}

export interface GreetOptions {
  fresh?: boolean
}

export type ClientMessage = { type: string; id: number; input: unknown }

export type ServerMessage =
  | { type: 'result'; id: number; result?: unknown; error?: string }
  | { type: 'event'; name: string; payload: unknown }

export const hello = request('hello', {
  input: z =>
    z.object({
      since: z.string().nullable(),
      known: z.string().optional(),
      tags: z.record(z.string(), z.string()).optional(),
    }),
  output: type<Hello>(),
  callers: 'any',
})

export const helloActive = helloField<string[]>('active')
export const helloReloadEpoch = helloField<string>('reload.epoch')

export const hubResync = wireEvent<void>('hub.resync')

export interface HubSocket {
  send(data: string, compress?: boolean): number
  getBufferedAmount?(): number
  sendBinary?(data: Uint8Array, compress?: boolean): number
  close(): void
  terminate(): void
}

export type HelloSource<T> = (caller: Caller, socket: HubSocket) => T | undefined

export interface Hub extends WireHost {
  open(socket: HubSocket, caller: Caller, encoding?: import('./outbound').Encoding): void
  drain?(socket: HubSocket): void
  message(socket: HubSocket, raw: string): void
  close(socket: HubSocket): void
  disconnect(device: string): void
  devices(): string[]
  broadcast<P>(event: WireEvent<P>, payload: P, to?: RequestCallers): void
  answer(type: string, input: unknown, caller: Caller): Promise<unknown>
  tell<P>(caller: Caller, event: WireEvent<P>, payload: P): void
  onLeave(listener: (caller: Caller) => void): Dispose
  greet<T>(field: HelloField<T>, value: HelloSource<T>, options?: GreetOptions): Dispose
}

export const hub = service<Hub>('hub')

export const hubOpen = event<(device: string) => void>('hub.open')
