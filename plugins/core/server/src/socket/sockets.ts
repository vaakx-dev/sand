import { createOutbound, createTraffic, methodName, type Caller, type ClientMessage, type ServerMessage, type Outbound, type Traffic } from '@sand/host-hub/contract'
import { errorMessage, isRecord } from '@sand/util'
import type { ServerWebSocket, WebSocketHandler } from 'bun'
import { stringifyWire } from './serialize'

export type Socket = ServerWebSocket<Caller>

export type Audience = (socket: Socket) => boolean

export const everyone: Audience = () => true

export interface SocketHandlers {
  leave(socket: Socket): void
  counted(pages: number): void
  answer(socket: Socket, request: ClientMessage): Promise<unknown>
  settle(session: string): void
  malformed(error: unknown): void
}

export const eventFrame = (name: string, payload: unknown) => stringifyWire({ type: 'event', name, payload } satisfies ServerMessage)

const resultFrame = (id: number, result: unknown) => stringifyWire({ type: 'result', id, result } satisfies ServerMessage)

const errorFrame = (id: number, error: string) => JSON.stringify({ type: 'result', id, error } satisfies ServerMessage)

const sessionOf = (input: unknown) => (isRecord(input) && typeof input.session === 'string' ? input.session : undefined)

const parse = (raw: string) => {
  const request = JSON.parse(raw) as ClientMessage
  if (typeof request?.id !== 'number' || typeof request.type !== 'string') throw new Error('The request has no id or type')
  return request
}

export const createSockets = (handlers: SocketHandlers) => {
  const clients = new Map<Socket, { outbound: Outbound; traffic: Traffic }>()

  const receive = async (socket: Socket, raw: string) => {
    const client = clients.get(socket)
    if (!client) return
    let request: ClientMessage
    try {
      request = parse(raw)
    } catch (error) {
      return handlers.malformed(new Error(`Dropped a malformed frame: ${errorMessage(error)}`))
    }
    const method = methodName(request.type)
    client.traffic.record('in ' + method, Buffer.byteLength(raw))
    let frame: string
    try {
      frame = resultFrame(request.id, await handlers.answer(socket, request))
    } catch (error) {
      frame = errorFrame(request.id, errorMessage(error))
    }
    const session = sessionOf(request.input)
    if (session) handlers.settle(session)
    client.outbound.send(frame, method, request.id, session)
  }

  const publish = (name: string, frame: () => string, to: Audience) => {
    let built: string | undefined
    for (const [socket, client] of clients) if (to(socket)) client.outbound.send(built ??= frame(), name)
  }

  const maxPayload = 64 * 1024 * 1024

  const websocket: WebSocketHandler<Caller> = {
    maxPayloadLength: maxPayload,
    backpressureLimit: 512 * 1024,
    drain: socket => clients.get(socket)?.outbound.drain(),
    open(socket) {
      const traffic = createTraffic('runtime', socket.data.device)
      clients.set(socket, { traffic, outbound: createOutbound(socket, traffic) })
      handlers.counted(clients.size)
    },
    close(socket) {
      clients.get(socket)?.outbound.close()
      clients.delete(socket)
      handlers.leave(socket)
      handlers.counted(clients.size)
    },
    message: (socket, data) => void receive(socket, String(data)),
  }

  return { publish, websocket, pages: () => clients.size }
}
