import type { Runtimes, RuntimeView } from '@sand/host-runtimes/contract'
import type { ServerWebSocket } from 'bun'
import { expect, spyOn, test } from 'bun:test'
import { type HubSocket, hubResync } from '../src/contract'
import { createHub } from '../src/hub'

const until = async (done: () => boolean) => {
  for (const start = Date.now(); !done(); await Bun.sleep(10)) if (Date.now() - start > 5000) throw new Error('timed out')
}

test('a runtime link that drops and comes back tells the page to resync, and only then', async () => {
  const links: ServerWebSocket[] = []
  const server = Bun.serve({
    port: 0,
    fetch: (request, served) => (served.upgrade(request) ? undefined : new Response('websocket only', { status: 400 })),
    websocket: { open: link => void links.push(link), message() {} },
  })
  const runtime: RuntimeView = {
    id: 'runtime',
    pid: 1,
    url: `http://127.0.0.1:${server.port}`,
    secret: 'secret',
    state: 'ready',
    activity: { sessions: [] },
    failed: [],
  }
  const runtimes: Runtimes = {
    current: () => runtime,
    live: () => [runtime],
    wait: async () => runtime,
    swap: async () => false,
    retire: async () => {},
    swapped: () => undefined,
    status: () => {
      throw new Error('not used')
    },
    tell: () => false,
  }
  const { hub, dispose } = createHub(runtimes, () => {})
  const frames: string[] = []
  const page: HubSocket = {
    send: raw => frames.push(raw),
    close() {},
    terminate() {},
  }

  hub.open(page, { device: 'phone', kind: 'phone' })
  await until(() => links.length === 1)
  using logs = spyOn(console, 'error').mockImplementation(() => {})
  links[0]!.close(4002, 'private-reason')
  await until(() => frames.length > 0)

  const records = logs.mock.calls.map(([line]) => String(line))
  expect(records.join('')).not.toMatch(/private-reason|secret/)
  expect(JSON.parse(records.find(line => line.includes('hub.upstream.closed'))!)).toMatchObject({
    runtime: runtime.id, code: 4002, reason: 'redacted', ageMs: expect.any(Number), idleMs: expect.any(Number),
  })
  expect(links).toHaveLength(2)
  expect(frames.map(raw => JSON.parse(raw).name)).toEqual([hubResync.id])
  dispose()
  void server.stop(true)
})

test('createUpstream aborts a hanging open after openTimeoutMs and calls lost', async () => {
  const { createUpstream } = await import('../src/upstream')
  const server = Bun.listen({
    hostname: '127.0.0.1',
    port: 0,
    socket: { data() {} },
  })
  const runtime: RuntimeView = {
    id: 'runtime',
    pid: 1,
    url: `http://127.0.0.1:${server.port}`,
    secret: 'secret',
    state: 'ready',
    activity: { sessions: [] },
    failed: [],
  }
  let lostCount = 0
  const started = Date.now()
  const upstream = createUpstream(
    runtime,
    { device: 'phone', kind: 'phone' },
    {
      message() {},
      lost: () => {
        lostCount++
      },
      reopened() {},
      alive: () => false,
      openTimeoutMs: 120,
    },
  )

  await until(() => lostCount === 1)
  expect(Date.now() - started).toBeLessThan(1000)
  upstream.close()
  server.stop(true)
})

test('hub caps runtimes.wait on hello to a short window and returns an error when no runtime starts', async () => {
  const waited: number[] = []
  const runtimes: Runtimes = {
    current: () => undefined,
    live: () => [],
    wait: async timeoutMs => {
      waited.push(timeoutMs ?? -1)
      return undefined
    },
    swap: async () => false,
    retire: async () => {},
    swapped: () => undefined,
    status: () => {
      throw new Error('not used')
    },
    tell: () => false,
  }
  const { hub, dispose } = createHub(runtimes, () => {})
  const frames: string[] = []
  const page: HubSocket = {
    send: raw => frames.push(raw),
    close() {},
    terminate() {},
  }

  hub.open(page, { device: 'phone', kind: 'phone' })
  hub.message(page, JSON.stringify({ id: 1, type: 'hello', input: { since: null } }))
  await until(() => frames.length === 1)

  expect(waited).toHaveLength(1)
  expect(waited[0]).toBeGreaterThan(0)
  expect(waited[0]).toBeLessThanOrEqual(8_000)
  expect(JSON.parse(frames[0]!)).toMatchObject({ type: 'result', id: 1, error: expect.any(String) })
  dispose()
})

test('hub sends an RPC error instead of terminating when an oversized result frame is dropped', async () => {
  const server = Bun.serve({
    port: 0,
    fetch: (request, served) => (served.upgrade(request) ? undefined : new Response('websocket only', { status: 400 })),
    websocket: {
      message(link, raw) {
        const request = JSON.parse(String(raw)) as { id: number }
        link.send(JSON.stringify({ type: 'result', id: request.id, result: 'x'.repeat(2048) }))
      },
    },
  })
  const runtime: RuntimeView = {
    id: 'runtime',
    pid: 1,
    url: `http://127.0.0.1:${server.port}`,
    secret: 'secret',
    state: 'ready',
    activity: { sessions: [] },
    failed: [],
  }
  const runtimes: Runtimes = {
    current: () => runtime,
    live: () => [runtime],
    wait: async () => runtime,
    swap: async () => false,
    retire: async () => {},
    swapped: () => undefined,
    status: () => {
      throw new Error('not used')
    },
    tell: () => false,
  }
  const { hub, dispose } = createHub(runtimes, () => {})
  const frames: string[] = []
  let terminated = false
  const page: HubSocket = {
    send(raw) {
      if (raw.length > 1024) return 0
      frames.push(raw)
      return raw.length
    },
    close() {},
    terminate() {
      terminated = true
    },
  }

  hub.open(page, { device: 'phone', kind: 'phone' })
  hub.message(page, JSON.stringify({ id: 7, type: 'session.open', input: { session: 's1' } }))
  await until(() => frames.length === 1)

  expect(terminated).toBe(false)
  expect(JSON.parse(frames[0]!)).toMatchObject({ type: 'result', id: 7, error: expect.stringMatching(/too large/i) })
  dispose()
  void server.stop(true)
})

test('hub answers with an RPC error when forwarding rejects', async () => {
  const runtimes: Runtimes = {
    current: () => undefined,
    live: () => [],
    wait: async () => {
      throw new Error('runtime wait failed')
    },
    swap: async () => false,
    retire: async () => {},
    swapped: () => undefined,
    status: () => {
      throw new Error('not used')
    },
    tell: () => false,
  }
  const { hub, dispose } = createHub(runtimes, () => {})
  const frames: string[] = []
  const page: HubSocket = {
    send: raw => frames.push(raw),
    close() {},
    terminate() {},
  }

  hub.open(page, { device: 'phone', kind: 'phone' })
  hub.message(page, JSON.stringify({ id: 9, type: 'session.open', input: { session: 's1' } }))
  await until(() => frames.length === 1)

  expect(JSON.parse(frames[0]!)).toEqual({ type: 'result', id: 9, error: 'runtime wait failed' })
  dispose()
})

test('createUpstream clears queued backlog on close so failed requests do not replay on reconnect', async () => {
  const { createUpstream } = await import('../src/upstream')
  let accept = false
  const received: string[] = []
  let connections = 0
  const server = Bun.serve({
    port: 0,
    fetch(request, served) {
      if (!accept) return new Response('not ready', { status: 503 })
      return served.upgrade(request) ? undefined : new Response('websocket only', { status: 400 })
    },
    websocket: {
      open() {
        connections++
      },
      message(_, raw) {
        received.push(String(raw))
      },
    },
  })
  const runtime: RuntimeView = {
    id: 'runtime',
    pid: 1,
    url: `http://127.0.0.1:${server.port}`,
    secret: 'secret',
    state: 'ready',
    activity: { sessions: [] },
    failed: [],
  }
  let lostCount = 0
  const upstream = createUpstream(
    runtime,
    { device: 'phone', kind: 'phone' },
    {
      message() {},
      lost: () => {
        lostCount++
        accept = true
      },
      reopened() {},
      alive: () => true,
    },
  )

  upstream.send(JSON.stringify({ id: 1, type: 'stale.request', input: {} }))
  await until(() => lostCount >= 1)
  await until(() => connections === 1)
  await Bun.sleep(50)

  expect(received).toEqual([])
  upstream.close()
  void server.stop(true)
})

test('hub routes permissions.answer with session to the draining runtime holding that session', async () => {
  const received: { runtime: string; message: unknown }[] = []
  const makeServer = (name: string) =>
    Bun.serve({
      port: 0,
      fetch: (request, served) => (served.upgrade(request) ? undefined : new Response('websocket only', { status: 400 })),
      websocket: {
        message(link, raw) {
          const parsed = JSON.parse(String(raw)) as { id: number; type: string; input: unknown }
          received.push({ runtime: name, message: parsed })
          link.send(JSON.stringify({ type: 'result', id: parsed.id, result: { from: name } }))
        },
      },
    })
  const currentServer = makeServer('current')
  const drainingServer = makeServer('draining')
  const current: RuntimeView = {
    id: 'rt-current',
    pid: 1,
    url: `http://127.0.0.1:${currentServer.port}`,
    secret: 'secret',
    state: 'ready',
    activity: { sessions: [] },
    failed: [],
  }
  const draining: RuntimeView = {
    id: 'rt-draining',
    pid: 2,
    url: `http://127.0.0.1:${drainingServer.port}`,
    secret: 'secret',
    state: 'draining',
    activity: { sessions: ['sess-1'] },
    failed: [],
  }
  const runtimes: Runtimes = {
    current: () => current,
    live: () => [current, draining],
    wait: async () => current,
    swap: async () => false,
    retire: async () => {},
    swapped: () => undefined,
    status: () => {
      throw new Error('not used')
    },
    tell: () => false,
  }
  const { hub, dispose } = createHub(runtimes, () => {})
  const frames: string[] = []
  const page: HubSocket = {
    send: raw => frames.push(raw),
    close() {},
    terminate() {},
  }

  hub.open(page, { device: 'browser', kind: 'browser' })
  hub.message(page, JSON.stringify({ id: 42, type: 'permissions.answer', input: { id: 'dec-1', answer: 'once', session: 'sess-1' } }))
  await until(() => frames.length === 1)

  expect(JSON.parse(frames[0]!)).toEqual({ type: 'result', id: 42, result: { from: 'draining' } })
  expect(received).toHaveLength(1)
  expect(received[0]!.runtime).toBe('draining')
  dispose()
  void currentServer.stop(true)
  void drainingServer.stop(true)
})
