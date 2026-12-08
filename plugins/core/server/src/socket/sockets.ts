import type { Caller, ClientMessage, ServerMessage } from '@sand/host-hub/contract'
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

export const deliver = (socket: Socket, payload: string) => {
  if (socket.send(payload) === 0) socket.terminate()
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
  const clients = new Set<Socket>()

  const receive = async (socket: Socket, raw: string) => {
    let request: ClientMessage
    try {
      request = parse(raw)
    } catch (error) {
      return handlers.malformed(new Error(`Dropped a malformed frame: ${errorMessage(error)}`))
    }
    let frame: string
    try {
      frame = resultFrame(request.id, await handlers.answer(socket, request))
    } catch (error) {
      frame = errorFrame(request.id, errorMessage(error))
    }
    const session = sessionOf(request.input)
    if (session) handlers.settle(session)
    deliver(socket, frame)
  }

  const publish = (frame: () => string, to: Audience) => {
    let built: string | undefined
    for (const client of clients) if (to(client)) deliver(client, (built ??= frame()))
  }

  const maxPayload = 64 * 1024 * 1024

  const websocket: WebSocketHandler<Caller> = {
    maxPayloadLength: maxPayload,
    backpressureLimit: maxPayload,
    open(socket) {
      clients.add(socket)
      handlers.counted(clients.size)
    },
    close(socket) {
      clients.delete(socket)
      handlers.leave(socket)
      handlers.counted(clients.size)
    },
    message: (socket, data) => void receive(socket, String(data)),
  }

  return { publish, websocket, pages: () => clients.size }
}
