import type { Route, SocketInit, Transport, TransportSocket } from '@sand/devices-contract'
import { createRpcLink, type Request } from '@sand/host-hub/contract'
import { errorMessage } from '@sand/util'
import { TimedOut } from '../errors/timed-out'
import { seconds } from '../time/seconds'

export interface LinkListener {
  event(link: Link, name: string, payload: unknown): void
  closed(link: Link, reason: string): void
  closedError(): Error
}

export interface Link {
  readonly route: Route
  readonly transport: Transport
  call<I, O>(request: Request<I, O>, input: I, timeout: number): Promise<O>
  closed(): boolean
  heard(): number
  retire(max: number): void
  close(): void
}

export const openLink = async (
  route: Route,
  transport: Transport,
  path: string,
  init: SocketInit,
  listener: LinkListener,
): Promise<Link> => {
  let socket: TransportSocket | undefined
  let heardAt = Date.now()
  let closed = false
  let retiring = false
  let retireTimer: ReturnType<typeof setTimeout> | undefined

  const rpc = createRpcLink({
    send(raw) {
      try {
        socket!.send(raw)
      } catch (error) {
        lost(errorMessage(error))
        throw error
      }
    },
    closedError: () => listener.closedError(),
    timeoutError: (id, wait) => new TimedOut(`${id} got no answer within ${seconds(wait)}`),
    onEvent: (name, payload) => listener.event(link, name, payload),
    onSettled: () => {
      if (retiring && rpc.pendingCount() === 0) link.close()
    },
  })

  const shut = () => {
    clearTimeout(retireTimer)
    socket?.close()
    rpc.close()
  }

  const receive = (raw: string) => {
    heardAt = Date.now()
    if (!closed) rpc.receive(raw)
  }

  const lost = (reason: string) => {
    if (closed) return
    closed = true
    listener.closed(link, reason)
    shut()
  }

  const link: Link = {
    route,
    transport,
    call<I, O>(request: Request<I, O>, input: I, wait: number) {
      if (closed || !socket) return Promise.reject(listener.closedError())
      return rpc.call(request, input, wait)
    },
    closed: () => closed,
    heard: () => heardAt,
    retire(max) {
      retiring = true
      if (rpc.pendingCount() === 0) return link.close()
      retireTimer = setTimeout(() => link.close(), max)
    },
    close() {
      if (closed) return
      closed = true
      shut()
    },
  }

  socket = await transport.socket(path, { message: receive, closed: lost }, init)
  if (closed) socket.close()
  else if (init.signal.aborted) link.close()
  return link
}
