import type { WakeSource } from '@sand/devices-contract'
import { joinDisposers } from '@sand/util'
import { listen } from '@vaakx-dev/vrui'

export const pageVisible = () => document.visibilityState === 'visible'

const watchNetwork = (listener: (cause: string) => void) => {
  const { connection } = navigator as Navigator & { connection?: EventTarget & { type?: string } }
  if (!connection) return () => {}
  let previous = connection.type
  return listen(connection, 'change', () => {
    if (connection.type && connection.type === previous) return
    previous = connection.type
    listener('network')
  })
}

export const browserWake = (): WakeSource => ({
  online: () => navigator.onLine,
  onWake(listener) {
    const shown = () => {
      if (pageVisible()) listener('visible')
    }
    return joinDisposers(
      watchNetwork(listener),
      listen(window, 'online', () => listener('online')),
      listen(window, 'offline', () => listener('offline')),
      listen(window, 'focus', () => listener('focus')),
      listen(window, 'pageshow', () => listener('pageshow')),
      listen(document, 'visibilitychange', shown),
    )
  },
})
