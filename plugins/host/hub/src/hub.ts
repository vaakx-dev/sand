import type { Runtimes } from '@sand/host-runtimes/contract'
import { type Client, createClient, send } from './client'
import { type Caller, callerAllowed, createHandlers, type Hub, type HubSocket } from './contract'
import { createDownstream } from './downstream'
import { eventFrame } from './frames'
import { createGreetings } from './greetings'
import { createLinks } from './links'
import { createReceiver } from './receive'

export const createHub = (runtimes: Runtimes, opened: (device: string) => void) => {
  const clients = new Map<HubSocket, Client>()
  const byCaller = new Map<Caller, Client>()
  const leaves = new Set<(caller: Caller) => void>()
  const handlers = createHandlers()
  const greetings = createGreetings()
  const links = createLinks(runtimes, createDownstream(runtimes, greetings))
  const receive = createReceiver({ runtimes, handlers, upstream: links.upstream })

  const forget = (client: Client) => {
    client.open = false
    client.outbound.close()
    client.waiting.clear()
    links.close(client)
    for (const listener of [...leaves]) listener(client.caller)
  }

  const hub: Hub = {
    open(socket, caller, encoding) {
      const client = createClient(socket, { ...caller }, encoding)
      clients.set(socket, client)
      byCaller.set(client.caller, client)
      links.sync(client)
      opened(caller.device)
    },
    drain(socket) {
      clients.get(socket)?.outbound.drain()
    },
    message(socket, raw) {
      const client = clients.get(socket)
      if (client) receive(client, raw)
    },
    close(socket) {
      const client = clients.get(socket)
      if (!client) return
      clients.delete(socket)
      byCaller.delete(client.caller)
      forget(client)
    },
    disconnect(device) {
      for (const [socket, client] of clients) {
        if (client.caller.device !== device) continue
        clients.delete(socket)
        byCaller.delete(client.caller)
        forget(client)
        socket.close()
      }
    },
    devices: () => [...new Set([...clients.values()].map(client => client.caller.device))],
    broadcast(event, payload, to = 'any') {
      const raw = eventFrame(event.id, payload)
      for (const client of clients.values()) if (callerAllowed(to, client.caller.kind)) send(client, raw, event.id)
    },
    tell(caller, event, payload) {
      const client = byCaller.get(caller)
      if (client) send(client, eventFrame(event.id, payload), event.id)
    },
    onLeave(listener) {
      leaves.add(listener)
      return () => void leaves.delete(listener)
    },
    handle: handlers.handle,
    answer: handlers.answer,
    greet: greetings.greet,
  }

  const sync = () => {
    for (const client of clients.values()) links.sync(client)
  }

  const dispose = () => {
    for (const client of clients.values()) forget(client)
    clients.clear()
    byCaller.clear()
  }

  return { hub, sync, dispose }
}
