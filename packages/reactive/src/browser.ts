import { once, scoped } from './scope'

const IDLE_TIMEOUT_MS = 2000
const IDLE_FALLBACK_MS = 1000

const host = () => (typeof window !== 'undefined' ? window : globalThis) as typeof window

export function listen<E extends Event = Event>(
  target: EventTarget,
  type: string,
  handler: (event: E) => void,
  options?: boolean | AddEventListenerOptions,
): () => void {
  const listener = handler as EventListener
  target.addEventListener(type, listener, options)
  return scoped(once(() => target.removeEventListener(type, listener, options)))
}

export function onTimeout(fn: () => void, ms?: number): () => void {
  const env = host()
  let id: number | undefined
  const dispose = scoped(
    once(() => {
      if (id !== undefined) env.clearTimeout(id)
    }),
  )
  id = env.setTimeout(() => {
    dispose()
    fn()
  }, ms)
  return dispose
}

export function onInterval(fn: () => void, ms?: number): () => void {
  const env = host()
  const id = env.setInterval(fn, ms)
  return scoped(once(() => env.clearInterval(id)))
}

export function onRaf(fn: FrameRequestCallback): () => void {
  const env = host()
  if (typeof env.requestAnimationFrame !== 'function') {
    return onTimeout(() => fn(performance.now()), 16)
  }
  let id: number | undefined
  const dispose = scoped(
    once(() => {
      if (id !== undefined) env.cancelAnimationFrame(id)
    }),
  )
  id = env.requestAnimationFrame(time => {
    dispose()
    fn(time)
  })
  return dispose
}

export function onIdle(fn: () => void): () => void {
  const env = host()
  if (typeof env.requestIdleCallback !== 'function') return onTimeout(fn, IDLE_FALLBACK_MS)
  let id: number | undefined
  const dispose = scoped(
    once(() => {
      if (id !== undefined) env.cancelIdleCallback(id)
    }),
  )
  id = env.requestIdleCallback(
    () => {
      dispose()
      fn()
    },
    { timeout: IDLE_TIMEOUT_MS },
  )
  return dispose
}

export type MediaHandler = (matches: boolean, media: MediaQueryList) => void

export function onMedia(query: string | MediaQueryList, fn: MediaHandler): () => void {
  const env = host()
  const list = typeof query === 'string' ? env.matchMedia(query) : query
  const handler = () => fn(list.matches, list)
  handler()
  return listen(list, 'change', handler)
}

export function resizeObserver(
  owner: Element,
  fn: ResizeObserverCallback,
  options?: ResizeObserverOptions,
): ResizeObserver {
  const observer = new ResizeObserver(fn)
  observer.observe(owner, options)
  scoped(once(() => observer.disconnect()))
  return observer
}

export function intersectionObserver(
  owner: Element,
  fn: IntersectionObserverCallback,
  options?: IntersectionObserverInit,
): IntersectionObserver {
  const observer = new IntersectionObserver(fn, options)
  observer.observe(owner)
  scoped(once(() => observer.disconnect()))
  return observer
}
