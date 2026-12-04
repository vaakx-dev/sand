import { deviceParams, type SocketHandlers, type SocketInit, type TransportSocket, type ViaFrame, viaClose, viaFrame, viaOpen, viaSend } from '@sand/devices-contract'
import { errorMessage, untilAborted } from '@sand/util'
import { sendQueue } from './queue'
import type { ViaRelay } from './relay'

const ticketOf = (path: string) => {
  const ticket = new URL(path, 'http://via.invalid').searchParams.get(deviceParams.ticket)
  if (!ticket) throw new Error(`can't open ${path} through another PC`)
  return ticket
}

interface ViaSocket {
  relay: ViaRelay
  pc: string
  path: string
  handlers: SocketHandlers
  init: SocketInit
}

const openStream = (relay: ViaRelay, pc: string, ticket: string, { timeout, signal }: SocketInit) => {
  const opening = relay.call(viaOpen, { pc, ticket }, { timeout })
  opening.then(
    ({ stream }) => {
      if (signal.aborted) void relay.call(viaClose, { stream }).catch(() => {})
    },
    () => {},
  )
  return untilAborted(opening, signal)
}

export const openViaSocket = async ({ relay, pc, path, handlers, init }: ViaSocket): Promise<TransportSocket> => {
  const ticket = ticketOf(path)
  const early: ViaFrame[] = []
  let stream: string | undefined
  let closed = false

  const outbox = sendQueue()

  const finish = (reason: string) => {
    if (closed) return
    closed = true
    outbox.cancel()
    stopFrames()
    handlers.closed(reason)
  }

  const deliver = (frame: ViaFrame) => {
    if ('closed' in frame) finish(frame.closed)
    else if (!closed) handlers.message(frame.data)
  }

  const stopFrames = relay.on(viaFrame, frame => {
    if (stream === undefined) early.push(frame)
    else if (frame.stream === stream) deliver(frame)
  })

  try {
    stream = (await openStream(relay, pc, ticket, init)).stream
  } catch (error) {
    stopFrames()
    throw error
  }
  const opened = stream
  for (const frame of early.splice(0)) if (frame.stream === opened) deliver(frame)

  return {
    send(data) {
      if (closed) return
      outbox.push(() => relay.call(viaSend, { stream: opened, data }).catch((error: unknown) => finish(`relay lost: ${errorMessage(error)}`)))
    },
    close() {
      if (closed) return
      closed = true
      stopFrames()
      outbox.close(() => relay.call(viaClose, { stream: opened }).catch(() => {}))
    },
  }
}
