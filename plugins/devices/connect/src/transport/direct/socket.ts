import type { SocketHandlers, SocketInit, TransportSocket } from '@sand/devices-contract'
import { wireGzip } from '@sand/host-hub/contract'
import { errorMessage } from '@sand/util'
import { trace } from '../../diagnostics'
import { TimedOut } from '../../errors/timed-out'
import { Unreachable } from '../../errors/unreachable'
import { seconds } from '../../time/seconds'

const socketUrl = (base: string, path: string) => {
  const url = new URL(path, base)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  if (typeof DecompressionStream === 'function') url.searchParams.set('wire', wireGzip)
  return url.href
}

export const openDirectSocket = (base: string, path: string, handlers: SocketHandlers, { timeout, signal }: SocketInit) =>
  new Promise<TransportSocket>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const socket = new WebSocket(socketUrl(base, path))
    socket.binaryType = 'arraybuffer'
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
    let incoming = Promise.resolve()
    let queued = 0
    let queuedBytes = 0
    socket.addEventListener('message', event => {
      const data = event.data
      const size = typeof data === 'string' ? data.length * 2 : data.byteLength
      if (closed) return
      if (queued >= 512 || (queued && queuedBytes + size > 8 * 1024 * 1024)) {
        notifyClosed('Socket decoder is behind')
        socket.close()
        return
      }
      queued++
      queuedBytes += size
      incoming = incoming.then(async () => {
        queued--
        queuedBytes -= size
        if (closed) return
        if (typeof data === 'string') return handlers.message(data)
        const body = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))
        handlers.message(await new Response(body).text())
      }).catch(() => {
        notifyClosed('Unreadable socket message')
        socket.close()
      })
    })
    socket.addEventListener('close', event => {
      settle()
      trace({ event: 'close', code: event.code })
      if (opened) void incoming.then(() => notifyClosed(event.reason || `socket closed (${event.code})`))
      else reject(new Unreachable(`${base} refused the socket`))
    })
  })
