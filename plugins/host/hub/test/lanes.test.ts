import type { Runtimes, RuntimeView } from '@sand/host-runtimes/contract'
import { expect, test } from 'bun:test'
import { helloField, type HubSocket, wireEvent } from '../src/contract'
import { createHub } from '../src/hub'

test('a missing runtime shares equal hello waits without blocking a live session or duplicating greeting work', async () => {
  const waiting = Promise.withResolvers<RuntimeView>()
  const opened = Promise.withResolvers<void>()
  const greeted = Promise.withResolvers<void>()
  const helloReceived = Promise.withResolvers<void>()
  const calls: string[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch: (request, server) => server.upgrade(request) ? undefined : new Response(null, { status: 400 }),
    websocket: {
      message(socket, data) {
        const { id, type, input } = JSON.parse(String(data))
        calls.push(type)
        socket.send(JSON.stringify({ type: 'result', id, result: { fresh: { sync: input.since } } }))
        if (type === 'session.open') opened.resolve()
      },
    },
  })
  let runtime: RuntimeView | undefined
  let waits = 0
  const runtimes = {
    current: () => runtime,
    live: () => runtime ? [runtime] : [],
    wait: () => { waits++; return waiting.promise },
    swap: async () => false,
    retire: async () => {},
    swapped: () => undefined,
    status: () => { throw new Error('not used') },
    tell: () => false,
  } satisfies Runtimes
  const { hub, dispose } = createHub(runtimes, () => {})
  hub.greet(helloField<string>('epoch'), () => {
    helloReceived.resolve()
    return 'new'
  }, { fresh: true })
  const frames: string[] = []
  const phone: HubSocket = {
    send(raw) {
      frames.push(raw)
      if (JSON.parse(raw).id === 2) greeted.resolve()
      return frames.length === 1 ? -1 : 1
    },
    close() {}, terminate() {},
  }
  try {
    hub.open(phone, { kind: 'phone', device: 'page' })
    for (const id of [1, 2]) hub.message(phone, JSON.stringify({ id, type: 'hello', input: { since: 'cursor' } }))
    expect(waits).toBe(1)
    runtime = { id: 'new', pid: 1, url: server.url.href, state: 'ready', secret: 'fixture', activity: { sessions: [] }, failed: [] }
    const update = wireEvent<{ id: string }>('agent.change')
    for (let n = 0; n < 30; n++) hub.broadcast(update, { id: String(n) })
    hub.message(phone, JSON.stringify({ id: 3, type: 'session.open', input: { session: 'idle' } }))
    await opened.promise
    waiting.resolve(runtime)
    await helloReceived.promise
    hub.drain?.(phone)
    await greeted.promise
    expect(calls).toEqual(['session.open', 'hello'])
    expect(JSON.parse(frames[1]!).id).toBe(3)
    expect(frames.map(raw => JSON.parse(raw)).filter(frame => frame.result?.fresh.sync === 'cursor').map(frame => frame.id)).toEqual([1, 2])
  } finally {
    dispose()
    await server.stop(true)
  }
})
