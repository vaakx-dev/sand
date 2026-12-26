import type { WakeSource } from '@sand/devices-contract'
import { timer } from '../time/timer'

const TYPE_LOSS_DELAY_MS = 1000
const priority = ['focus', 'pageshow', 'visible', 'online', 'network']

export const pageVisible = () => document.visibilityState === 'visible'

const watchNetwork = (listener: (cause: string) => void, signal: AbortSignal) => {
  const { connection } = navigator as Navigator & { connection?: EventTarget & { type?: string } }
  if (!connection) return
  let previous = connection.type || undefined
  const missing = timer()
  signal.addEventListener('abort', missing.clear, { once: true })
  connection.addEventListener(
    'change',
    () => {
      const type = connection.type || undefined
      missing.clear()
      if (type === previous) return
      if (!type) {
        missing.set(TYPE_LOSS_DELAY_MS, () => {
          previous = undefined
          listener('network')
        })
        return
      }
      previous = type
      listener('network')
    },
    { signal },
  )
}

export const browserWake = (): WakeSource => ({
  online: () => navigator.onLine,
  onWake(listener) {
    const controller = new AbortController()
    const { signal } = controller
    const burst = timer()
    let pending: string | undefined
    const notify = (cause: string) => {
      if (cause === 'hidden' || cause === 'offline') {
        burst.clear()
        pending = undefined
        return listener(cause)
      }
      if (pending && priority.indexOf(pending) >= priority.indexOf(cause)) return
      pending = cause
      burst.set(0, () => {
        pending = undefined
        listener(cause)
      })
    }
    signal.addEventListener('abort', burst.clear, { once: true })
    watchNetwork(notify, signal)
    for (const event of ['online', 'offline', 'focus', 'pageshow']) window.addEventListener(event, () => notify(event), { signal })
    document.addEventListener('visibilitychange', () => notify(pageVisible() ? 'visible' : 'hidden'), { signal })
    return () => controller.abort()
  },
})
