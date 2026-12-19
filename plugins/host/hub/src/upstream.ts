import { upstreamSocketUrl } from '@sand/boot'
import type { RuntimeView } from '@sand/host-runtimes/contract'
import { connectionLog, socketDiagnostics, type Caller } from './contract'

const retryDelay = 1000
const defaultOpenTimeout = 6_000

interface UpstreamHandlers {
  message(raw: string): void
  lost(): void
  reopened(): void
  alive(): boolean
  openTimeoutMs?: number
}

export interface Upstream {
  send(raw: string): void
  close(): void
}

export const createUpstream = (runtime: RuntimeView, caller: Caller, handlers: UpstreamHandlers): Upstream => {
  const backlog: string[] = []
  const maxBacklog = 4 * 1024 * 1024
  let bytes = 0
  const openTimeoutMs = handlers.openTimeoutMs ?? defaultOpenTimeout
  let closed = false
  let retry: Timer | undefined
  let openTimer: Timer | undefined
  let socket: WebSocket
  let wasOpen = false

  const connect = () => {
    const opened = new WebSocket(upstreamSocketUrl(runtime.url, runtime.secret, caller))
    socket = opened
    const diagnostics = socketDiagnostics(caller)
    let settled = false

    const fail = (event?: CloseEvent) => {
      if (settled || closed || socket !== opened) return
      settled = true
      connectionLog(event ? 'hub.upstream.closed' : 'hub.upstream.timeout', {
        runtime: runtime.id, pid: runtime.pid, queued: backlog.length, timeoutMs: event ? undefined : openTimeoutMs,
        ...diagnostics.snapshot(event?.code, event?.reason),
      })
      clearTimeout(openTimer)
      backlog.length = 0
      bytes = 0
      handlers.lost()
      if (handlers.alive()) retry = setTimeout(connect, retryDelay)
    }

    openTimer = setTimeout(() => {
      if (settled || closed || socket !== opened || opened.readyState === WebSocket.OPEN) return
      fail()
      opened.close()
    }, openTimeoutMs)

    opened.addEventListener('open', () => {
      if (settled || closed || socket !== opened) return opened.close()
      clearTimeout(openTimer)
      bytes = 0
      for (const raw of backlog.splice(0)) opened.send(raw)
      if (wasOpen) handlers.reopened()
      wasOpen = true
    })
    opened.addEventListener('message', event => {
      if (closed || settled || socket !== opened) return
      diagnostics.activity()
      handlers.message(String(event.data))
    })
    opened.addEventListener('close', fail)
  }

  connect()

  return {
    send(raw) {
      if (closed) throw new Error('The runtime link is closed')
      if (socket.readyState === WebSocket.OPEN) {
        if (socket.bufferedAmount >= maxBacklog) throw new Error('The runtime link is busy')
        return socket.send(raw)
      }
      const size = Buffer.byteLength(raw)
      if (backlog.length >= 128 || bytes + size > maxBacklog) throw new Error('The runtime startup queue is full')
      backlog.push(raw)
      bytes += size
    },
    close() {
      closed = true
      clearTimeout(openTimer)
      clearTimeout(retry)
      backlog.length = 0
      bytes = 0
      socket.close()
    },
  }
}
