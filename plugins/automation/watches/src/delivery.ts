import { errorMessage } from '@sand/util'
import type { Book } from './book'
import type { Handled, Handler } from './contract'
import { nextWakeAt, woke } from './pace'
import { batchOf, empty, joined } from './queue'
import type { Stored } from './store'

export interface Timings {
  debounce_ms: number
  retry_ms: number
}

type Attempt = { kind: 'handled'; handled: Handled } | { kind: 'failed'; error: string }

export const createDelivery = (book: Book, handlers: Map<string, Handler>, { debounce_ms, retry_ms }: Timings, drained: (id: string) => void) => {
  const timers = new Map<string, Timer>()
  const running = new Map<string, AbortController>()
  let stopped = false

  const later = (id: string, ms: number) => {
    if (timers.has(id) || running.has(id) || stopped) return
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id)
        void send(id)
      }, ms),
    )
  }

  const attempt = async ({ watch, queue }: Stored, handler: Handler, signal: AbortSignal): Promise<Attempt> => {
    try {
      return { kind: 'handled', handled: await handler(watch, batchOf(queue, watch.target), signal) }
    } catch (error) {
      return { kind: 'failed', error: errorMessage(error) }
    }
  }

  const soon = (id: string) => {
    const stored = book.get(id)
    const paced = stored ? nextWakeAt(stored.watch.pace, stored.wakes) - Date.now() : 0
    later(id, Math.max(debounce_ms, paced))
  }

  const settle = (id: string, done: Attempt) => {
    const found = book.get(id)
    if (!found) return
    const { watch, queue, sending = empty, wakes, ...rest } = found
    if (done.kind === 'failed') {
      book.put({ ...rest, wakes, watch: { ...watch, error: done.error }, queue: joined(sending, queue) })
      return later(id, retry_ms)
    }
    const cleared = watch.error ? { ...watch, error: undefined } : watch
    const waiting = done.handled === 'kept' ? joined(sending, queue) : queue
    book.put({ ...rest, watch: cleared, queue: waiting, wakes: woke(watch.pace, wakes, Date.now()) })
    if (queue.changes.length) soon(id)
    else if (done.handled === 'done') drained(id)
  }

  const send = async (id: string) => {
    const stored = book.get(id)
    const handler = stored && handlers.get(stored.watch.owner)
    if (!stored?.queue.changes.length || !handler) return
    const controller = new AbortController()
    running.set(id, controller)
    book.put({ ...stored, queue: empty, sending: stored.queue })
    const done = await attempt(stored, handler, controller.signal)
    if (controller.signal.aborted) return
    running.delete(id)
    settle(id, done)
  }

  return {
    soon,
    idle: (id: string) => !timers.has(id) && !running.has(id),
    wake(owner: string) {
      for (const { watch, queue } of book.all()) if (watch.owner === owner && queue.changes.length) soon(watch.id)
    },
    forget(id: string) {
      clearTimeout(timers.get(id))
      timers.delete(id)
      running.get(id)?.abort()
      running.delete(id)
    },
    stop() {
      stopped = true
      for (const controller of running.values()) controller.abort()
      running.clear()
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    },
  }
}
