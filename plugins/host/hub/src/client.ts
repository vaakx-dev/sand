import { createOutbound, createTraffic, type Caller, type Encoding, type HelloTags, type HubSocket, type Outbound, type Traffic } from './contract'
import type { Upstream } from './upstream'

export interface HelloKnown {
  tag?: string
  tags?: HelloTags
}

export interface Pending {
  runtime?: string
  method: string
  session?: string
  bytes: number
  hello?: { key: string; known: HelloKnown; copies: number[] }
}

export interface Client {
  readonly socket: HubSocket
  readonly caller: Caller
  readonly upstreams: Map<string, Upstream>
  readonly waiting: Map<number, Pending>
  readonly outbound: Outbound
  readonly traffic: Traffic
  readonly encoding: Encoding
  pendingBytes: number
  open: boolean
}

export const createClient = (socket: HubSocket, caller: Caller, encoding: Encoding = 'native'): Client => {
  const traffic = createTraffic('gateway', caller.device)
  return {
    socket, caller, encoding, traffic, outbound: createOutbound(socket, traffic, encoding),
    upstreams: new Map(), waiting: new Map(), pendingBytes: 0, open: true,
  }
}

export const send = (client: Client, raw: string, name: string) => {
  if (client.open) client.outbound.send(raw, name)
}

export const sendResult = (client: Client, id: number, raw: string) => {
  const pending = client.waiting.get(id)
  if (!client.open || !pending) return
  client.waiting.delete(id)
  client.pendingBytes -= pending.bytes
  client.outbound.send(raw, pending.method, id, pending.session)
  if (!pending.hello?.copies.length) return
  const prefix = '{"type":"result","id":' + id + ','
  const body = raw.startsWith(prefix) ? raw.slice(prefix.length) : undefined
  for (const copy of pending.hello.copies) {
    const result = body ? '{"type":"result","id":' + copy + ',' + body : JSON.stringify({ ...JSON.parse(raw), id: copy })
    client.outbound.send(result, pending.method, copy)
  }
}

export const answer = (client: Client, id: number, outcome: { result?: unknown; error?: string }) =>
  sendResult(client, id, JSON.stringify({ type: 'result', id, ...outcome }))

export const fail = (client: Client, runtime: string) => {
  for (const [id, pending] of client.waiting) {
    if (pending.runtime === runtime) answer(client, id, { error: 'The sand runtime stopped' })
  }
}
