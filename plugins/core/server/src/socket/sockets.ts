import { createOutbound, createTraffic, maxPayloadLength, methodName, type Caller, type ClientMessage, type ServerMessage, type Outbound, type Traffic } from '@sand/host-hub/contract'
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

function eventEntity(name: string, payload: unknown) {
  const value = Array.isArray(payload) ? payload[0] : payload
  if (typeof value === 'string') return value
  if (!isRecord(value)) return undefined
  const id = isRecord(value.$session) ? value.$session.id : name === 'usage.thread.change' ? value.session : value.id
  return typeof id === 'string' ? id : undefined
}

export const eventFrame = (name: string, payload: unknown) => {
  const entity = createOutbound.routes(name) ? eventEntity(name, payload) : undefined
  return stringifyWire({ type: 'event', name, entity, payload })
}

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
    let raw: string | undefined
    let entity: string | undefined
    for (const [socket, client] of clients) {
      if (!to(socket)) continue
      if (raw === undefined) {
        raw = frame()
        if (createOutbound.routes(name)) entity = createOutbound.entity(raw)
      }
      client.outbound.send(raw, name, undefined, entity)
    }
  }

  const websocket: WebSocketHandler<Caller> = {
    maxPayloadLength,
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
