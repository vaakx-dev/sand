import type { Runtimes, RuntimeView } from '@sand/host-runtimes/contract'
import type { ServerWebSocket } from 'bun'
import { expect, test } from 'bun:test'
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
  links[0]!.close()
  await until(() => frames.length > 0)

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
