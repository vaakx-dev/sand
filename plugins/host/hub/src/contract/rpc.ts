import { isRecord } from '@sand/util'
import type { ClientMessage, Request, ServerMessage, WireEvent } from './index'

interface Waiter {
  resolve(value: unknown): void
  reject(error: unknown): void
  timer?: ReturnType<typeof setTimeout>
}

interface RpcLinkOptions {
  send(raw: string): void
  closedError(): Error
  timeoutError(requestId: string, timeout: number): Error
  onEvent?(name: string, payload: unknown): void
  onSettled?(): void
}

interface RpcLink {
  call<I, O>(request: Request<I, O>, input: I, timeout: number): Promise<O>
  on<P>(event: WireEvent<P>, listener: (payload: P) => void): () => void
  receive(raw: string): void
  close(error?: Error): void
  pendingCount(): number
  isClosed(): boolean
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

function parseServerMessage(raw: string): ServerMessage | undefined {
  const value = parseJson(raw)
  if (!isRecord(value)) return undefined
  if (value.type === 'event' && typeof value.name === 'string') return { type: 'event', name: value.name, payload: value.payload }
  if (value.type !== 'result' || typeof value.id !== 'number') return undefined
  return typeof value.error === 'string'
    ? { type: 'result', id: value.id, error: value.error }
    : { type: 'result', id: value.id, result: value.result }
}

function createRpcLink({ send, closedError, timeoutError, onEvent, onSettled }: RpcLinkOptions): RpcLink {
  const pending = new Map<number, Waiter>()
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  let next = 0
  let closed = false

  function take(id: number): Waiter | undefined {
    const waiter = pending.get(id)
    if (!waiter) return undefined
    pending.delete(id)
    if (waiter.timer !== undefined) clearTimeout(waiter.timer)
    return waiter
  }

  function deliver(id: number, type: string, input: unknown): void {
    try {
      send(JSON.stringify({ type, id, input } satisfies ClientMessage))
    } catch (error) {
      take(id)?.reject(error)
      onSettled?.()
    }
  }

  return {
    call<I, O>(request: Request<I, O>, input: I, timeout: number): Promise<O> {
      return new Promise<O>((resolve, reject) => {
        if (closed) return reject(closedError())
        const id = ++next
        const timer = Number.isFinite(timeout)
          ? setTimeout(() => {
              if (!take(id)) return
              reject(timeoutError(request.id, timeout))
              onSettled?.()
            }, timeout)
          : undefined
        pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer })
        deliver(id, request.id, input)
      })
    },
    on<P>(event: WireEvent<P>, listener: (payload: P) => void): () => void {
      const heard = listeners.get(event.id) ?? new Set<(payload: unknown) => void>()
      const wrapped = (payload: unknown) => listener(payload as P)
      heard.add(wrapped)
      listeners.set(event.id, heard)
      return () => {
        heard.delete(wrapped)
      }
    },
    receive(raw: string): void {
      const message = parseServerMessage(raw)
      if (!message || closed) return
      if (message.type === 'event') {
        onEvent?.(message.name, message.payload)
        for (const listener of listeners.get(message.name) ?? []) listener(message.payload)
        return
      }
      const waiter = take(message.id)
      if (!waiter) return
      if (message.error !== undefined) waiter.reject(new Error(message.error))
      else waiter.resolve(message.result)
      onSettled?.()
    },
    close(error?: Error): void {
      if (closed) return
      closed = true
      const reason = error ?? closedError()
      for (const waiter of pending.values()) {
        if (waiter.timer !== undefined) clearTimeout(waiter.timer)
        waiter.reject(reason)
      }
      pending.clear()
    },
    pendingCount: () => pending.size,
    isClosed: () => closed,
  }
}

export { createRpcLink, parseServerMessage, type RpcLink, type RpcLinkOptions }
