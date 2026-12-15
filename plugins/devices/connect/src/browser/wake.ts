import type { WakeSource } from '@sand/devices-contract'

export const pageVisible = () => document.visibilityState === 'visible'

const watchNetwork = (listener: (cause: string) => void, signal: AbortSignal) => {
  const { connection } = navigator as Navigator & { connection?: EventTarget & { type?: string } }
  if (!connection) return
  let previous = connection.type
  connection.addEventListener(
    'change',
    () => {
      if (connection.type && connection.type === previous) return
      previous = connection.type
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
    watchNetwork(listener, signal)
    for (const event of ['online', 'offline', 'focus', 'pageshow']) window.addEventListener(event, () => listener(event), { signal })
    document.addEventListener(
      'visibilitychange',
      () => {
        if (pageVisible()) listener('visible')
      },
      { signal },
    )
    return () => controller.abort()
  },
})
