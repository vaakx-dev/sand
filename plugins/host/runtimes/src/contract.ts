import type { RouteCaller } from '@sand/host-gateway/contract'
import { type Caller, request, type, wireEvent, type WireEvent, type Request as WireRequest } from '@sand/host-hub/contract'
import { type Dispose, event, service } from 'drydock'

export { createHostChannel } from './link/channel'

export type RuntimeHealth = 'starting' | 'ready' | 'failed' | 'restarting'

export type RuntimeAccess = 'denied' | 'public' | 'client'

export type RuntimeReason = 'start' | 'reload' | 'watch' | 'crash' | 'plugins' | 'update' | 'safe'

export type RuntimeState = 'ready' | 'draining'

export interface FailedPlugin {
  id: string
  error: string
}

export interface HostStatus {
  pid: number
  runtime: RuntimeHealth
  error?: string
  failed?: FailedPlugin[]
  draining: number
}

export interface SwapResult {
  swapped: boolean
  failed: FailedPlugin[]
  error?: string
}

export interface RuntimeActivity {
  sessions: string[]
}

export interface RuntimeChange {
  id: string
  reason: RuntimeReason
}

export interface HostCall {
  type: 'call'
  id: number
  request: string
  input: unknown
  caller?: Caller
}

export interface HostAnswer {
  result?: unknown
  error?: string
}

export type RuntimeMessage =
  | { type: 'pong'; sequence: number }
  | { type: 'ready'; url: string; failed: FailedPlugin[] }
  | { type: 'failed'; failed: FailedPlugin[] }
  | { type: 'activity'; activity: RuntimeActivity }
  | { type: 'handed'; sessions: string[] }
  | { type: 'drained' }
  | HostCall

export type HostMessage =
  | { type: 'ping'; sequence: number }
  | { type: 'promote'; held: string[] }
  | { type: 'hold'; sessions: string[] }
  | { type: 'drain'; detach?: boolean }
  | { type: 'release'; sessions: string[] }
  | { type: 'stop' }
  | ({ type: 'answer'; id: number } & HostAnswer)
  | { type: 'event'; name: string; payload: unknown }

export interface HostChannel {
  call<I, O>(request: WireRequest<I, O>, input: I, timeout?: number): Promise<O>
  ask<I, O>(request: WireRequest<I, O>, input: I, caller: Caller): Promise<O>
  on<P>(event: WireEvent<P>, listener: (payload: P) => void): Dispose
}

export interface Runtime {
  id: string
  access(request: Request): RuntimeAccess
  caller(request: Request): RouteCaller | undefined
  listening(url: string): void
  swap(): Promise<SwapResult>
  handed(session: string): void
  owns(session: string): boolean
}

export interface RuntimeView {
  readonly id: string
  readonly pid: number
  readonly url: string
  readonly secret: string
  readonly state: RuntimeState
  readonly activity: RuntimeActivity
  readonly failed: readonly FailedPlugin[]
}

export interface Runtimes {
  current(): RuntimeView | undefined
  live(): RuntimeView[]
  wait(timeout: number): Promise<RuntimeView | undefined>
  swap(reason: RuntimeReason): Promise<boolean>
  retire(): Promise<void>
  swapped(): SwapResult | undefined
  status(): HostStatus
  tell<P>(runtime: string, event: WireEvent<P>, payload: P): boolean
}

export const listFailed = (failed: readonly FailedPlugin[]) => failed.map(plugin => `${plugin.id}: ${plugin.error}`).join('; ')

export const runtimes = service<Runtimes>('runtimes')
export const runtime = service<Runtime>('runtime')
export const hostChannel = service<HostChannel>('hostChannel')

export const hostRuntimes = event<() => void>('host.runtimes')
export const hostEvent = event<(event: WireEvent<unknown>, payload: unknown) => void>('host.event')
export const runtimeDrain = event<() => void>('runtime.drain')
export const runtimeRelease = event<(sessions: string[]) => void>('runtime.release')

export const swapWaitMs = 180_000

export const runtimesSafe = request('runtimes.safe', { input: z => z.object({ on: z.boolean() }), output: type<boolean>() })
export const runtimesReload = request('runtimes.reload', { input: z => z.object({}), output: type<SwapResult>(), callers: 'runtime', waitMs: swapWaitMs })
export const runtimesSwapped = request('runtimes.swapped', { input: z => z.object({}), output: type<SwapResult | undefined>(), callers: 'any' })

export const runtimeChanged = wireEvent<RuntimeChange>('runtime.changed')
export const runtimeFailed = wireEvent<string>('runtime.failed')
