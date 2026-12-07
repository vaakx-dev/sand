import { ticketSocketPath } from '@sand/devices-contract'
import { trimSlash } from '@sand/util'

const OPEN_TIMEOUT_MS = 5000

export interface SocketHandlers {
  message(raw: string): void
  closed(): void
}

export interface DaemonSocket {
  send(raw: string): void
  close(): void
}

const socketUrl = (url: string, ticket: string) => `${trimSlash(url).replace(/^http/, 'ws')}${ticketSocketPath(ticket)}`

const opened = (socket: WebSocket) =>
  new Promise<void>((resolve, reject) => {
    const fail = () => {
      clearTimeout(timer)
      socket.close()
      reject(new Error('could not reach sand'))
    }
    const timer = setTimeout(fail, OPEN_TIMEOUT_MS)
    socket.onopen = () => {
      clearTimeout(timer)
      resolve()
    }
    socket.onerror = fail
    socket.onclose = fail
  })

export const openSocket = async (url: string, ticket: string, handlers: SocketHandlers): Promise<DaemonSocket> => {
  const socket = new WebSocket(socketUrl(url, ticket))
  await opened(socket)
  socket.onerror = null
  socket.onclose = () => handlers.closed()
  socket.onmessage = ({ data }) => handlers.message(String(data))
  return {
    send: raw => socket.send(raw),
    close: () => socket.close(),
  }
}
