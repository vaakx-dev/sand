import { type IdentityReply, socketRefused, type TicketRefusal } from '@sand/devices-contract'
import { connectionLog, maxPayloadLength, socketDiagnostics, wireGzip, type Encoding, type Caller, type Hub, type ServerMessage } from '@sand/host-hub/contract'
import type { Server, ServerWebSocket } from 'bun'
import type { Proofs } from './access/proofs'
import type { Sessions } from './access/sessions'
import type { Respond } from './http/respond'

const idleTimeoutSecs = 120
const wsIdleTimeoutSecs = 45
const refusedClose = 4401

export type SocketData = { ok: true; caller: Caller; session: string; proof?: IdentityReply; encoding?: Encoding } | { ok: false; refusal: TicketRefusal }

export type Listen = (hostname: string, port: number) => Server<SocketData>

interface ListenOptions {
  respond: Respond
  hub: Pick<Hub, 'open' | 'message' | 'close' | 'drain'>
  sessions: Pick<Sessions, 'attach' | 'detach'>
  proofs: Pick<Proofs, 'attach'>
}

const refuse = (ws: ServerWebSocket<SocketData>, refusal: TicketRefusal) => {
  const frame: ServerMessage = { type: 'event', name: socketRefused.id, payload: refusal }
  ws.send(JSON.stringify(frame))
  ws.close(refusedClose, refusal.reason)
}

export const createListen =
  ({ respond, hub, sessions, proofs }: ListenOptions): Listen =>
  (hostname, port) => {
    const sockets = new WeakMap<object, ReturnType<typeof socketDiagnostics>>()
    return Bun.serve({
      port,
      hostname,
      ipv6Only: false,
      idleTimeout: idleTimeoutSecs,
      websocket: {
        data: {} as SocketData,
        maxPayloadLength,
        backpressureLimit: 512 * 1024,
        drain: ws => hub.drain?.(ws),
        perMessageDeflate: true,
        idleTimeout: wsIdleTimeoutSecs,
        sendPings: true,
        open: ws => {
          const { data } = ws
          sockets.set(ws, socketDiagnostics(data.ok ? data.caller : undefined))
          if (!data.ok) return refuse(ws, data.refusal)
          sessions.attach(data.session, ws)
          proofs.attach(ws, data.proof)
          hub.open(ws, data.caller, data.encoding)
        },
        message: (ws, data) => {
          sockets.get(ws)?.activity()
          hub.message(ws, String(data))
        },
        close: (ws, code, reason) => {
          connectionLog('gateway.socket.closed', { ...sockets.get(ws)?.snapshot(code, reason) })
          sessions.detach(ws)
          hub.close(ws)
        },
      },
      fetch: (request, server) =>
        respond(request, {
          address: server.requestIP(request)?.address,
          upgrade(data) {
            if (data.ok) {
              const gzip = new URL(request.url).searchParams.get('wire') === wireGzip
              if (gzip) request.headers.delete('sec-websocket-extensions')
              data.encoding = gzip ? 'gzip' : request.headers.get('sec-websocket-extensions')?.includes('permessage-deflate') ? 'native' : 'plain'
            }
            return server.upgrade(request, { data })
          },
        }),
    })
  }
