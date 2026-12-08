import type { Caller, HelloTags, HubSocket } from './contract'
import type { Upstream } from './upstream'

export interface HelloKnown {
  tag?: string
  tags?: HelloTags
}

export interface Client {
  readonly socket: HubSocket
  readonly caller: Caller
  readonly upstreams: Map<string, Upstream>
  readonly waiting: Map<number, string>
  readonly hellos: Map<number, HelloKnown>
  queue: Promise<void>
  open: boolean
}

export const createClient = (socket: HubSocket, caller: Caller): Client => ({
  socket,
  caller,
  upstreams: new Map(),
  waiting: new Map(),
  hellos: new Map(),
  queue: Promise.resolve(),
  open: true,
})

const COMPRESS_MIN_BYTES = 256

export const send = (client: Client, raw: string) => {
  if (client.open && client.socket.send(raw, raw.length >= COMPRESS_MIN_BYTES) === 0) client.socket.terminate()
}

export const answer = (client: Client, id: number, outcome: { result?: unknown; error?: string }) =>
  send(client, JSON.stringify({ type: 'result', id, ...outcome }))

export const sendResult = (client: Client, id: number, raw: string) => {
  if (!client.open) return
  if (client.socket.send(raw, raw.length >= COMPRESS_MIN_BYTES) !== 0) return
  answer(client, id, { error: 'The response was too large to send over the WebSocket' })
}

export const fail = (client: Client, runtime: string) => {
  for (const [id, owner] of client.waiting) {
    if (owner !== runtime) continue
    client.waiting.delete(id)
    client.hellos.delete(id)
    answer(client, id, { error: 'The sand runtime stopped' })
  }
}
