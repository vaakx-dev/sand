import type { SocketHandlers, SocketInit, TransportSocket } from '@sand/devices-contract'
import { errorMessage } from '@sand/util'
import { trace } from '../../diagnostics'
import { TimedOut } from '../../errors/timed-out'
import { Unreachable } from '../../errors/unreachable'
import { seconds } from '../../time/seconds'

const socketUrl = (base: string, path: string) => {
  const url = new URL(path, base)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.href
}

export const openDirectSocket = (base: string, path: string, handlers: SocketHandlers, { timeout, signal }: SocketInit) =>
  new Promise<TransportSocket>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const socket = new WebSocket(socketUrl(base, path))
    let opened = false

    const settle = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abandon)
    }
    const fail = (error: unknown) => {
      settle()
      reject(error)
      socket.close()
    }
    const abandon = () => fail(signal.reason)
    const timer = setTimeout(() => fail(new TimedOut(`${base} didn't open a socket within ${seconds(timeout)}`)), timeout)
    signal.addEventListener('abort', abandon, { once: true })

    let closed = false
    const notifyClosed = (reason: string) => {
      if (closed) return
      closed = true
      handlers.closed(reason)
    }

    socket.addEventListener('open', () => {
      settle()
      opened = true
      resolve({
        send(data) {
          if (socket.readyState !== WebSocket.OPEN) {
            notifyClosed('socket is not open')
            throw new Unreachable(`${base} socket is closed`)
          }
          try {
            socket.send(data)
          } catch (error) {
            notifyClosed(errorMessage(error))
            socket.close()
            throw error
          }
        },
        close: () => socket.close(),
      })
    })
    socket.addEventListener('message', event => handlers.message(String(event.data)))
    socket.addEventListener('close', event => {
      settle()
      trace({ event: 'close', code: event.code })
      if (opened) notifyClosed(event.reason || `socket closed (${event.code})`)
      else reject(new Unreachable(`${base} refused the socket`))
    })
  })
