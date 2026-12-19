import type { SocketHandlers, SocketInit, TransportSocket } from '@sand/devices-contract'
import { maxPayloadLength, wireGzip } from '@sand/host-hub/contract'
import { errorMessage } from '@sand/util'
import { trace } from '../../diagnostics'
import { TimedOut } from '../../errors/timed-out'
import { Unreachable } from '../../errors/unreachable'
import { seconds } from '../../time/seconds'

export async function decodeGzip(data: ArrayBuffer, limit = maxPayloadLength) {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let text = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return text + decoder.decode()
      bytes += value.byteLength
      if (bytes > limit) throw new Error('Socket message exceeds payload limit')
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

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
        let text: string
        try {
          text = typeof data === 'string' ? data : await decodeGzip(data)
        } catch {
          notifyClosed('Unreadable socket message')
          socket.close()
          return
        }
        if (!closed) handlers.message(text)
      }).catch(error => reportError(error))
    })
    socket.addEventListener('close', event => {
      settle()
      trace({ event: 'close', code: event.code })
      if (opened) void incoming.then(() => notifyClosed(event.reason || `socket closed (${event.code})`))
      else reject(new Unreachable(`${base} refused the socket`))
    })
  })
