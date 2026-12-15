import { brotliCompressSync, gzipSync } from 'node:zlib'
import { type ViaRelay, viaTransport } from '@sand/devices-connect'
import { devicePaths, type RelayChunk, viaChunk, viaClose, viaFetch } from '@sand/devices-contract'
import type { Caller, WireEvent } from '@sand/host-hub/contract'
import { mediaPath } from '@sand/media/contract'
import { afterEach, expect, jest, test } from 'bun:test'
import { forwardFetches } from '../src/forward/fetch'
import { viaHttpRoute } from '../src/forward/http'
import { createStreams } from '../src/forward/streams'

const TIMEOUT_MS = 300
let server: ReturnType<typeof Bun.serve> | undefined

afterEach(async () => {
  jest.useRealTimers()
  await server?.stop(true)
})

function stream() {
  const cancelled = Promise.withResolvers<void>()
  const { readable, writable } = new TransformStream<Uint8Array>()
  const writer = writable.getWriter()
  void writer.closed.catch(cancelled.resolve)
  const send = (text: string) => writer.write(new TextEncoder().encode(text))
  return { readable, send, end: () => writer.close(), cancelled: cancelled.promise }
}

const throughRelay = (respond: (request: Request) => Response, onChunk?: (chunk: RelayChunk) => void) => {
  server = Bun.serve({ port: 0, idleTimeout: 0, fetch: respond })
  const base = `http://127.0.0.1:${server.port}`
  const caller: Caller = { device: 'far-pc', kind: 'pc' }
  const listeners = new Set<(name: string, payload: unknown) => void>()
  const fetches = forwardFetches({
    tell: (_, event, payload) => {
      if (event.id === viaChunk.id) onChunk?.(payload as RelayChunk)
      listeners.forEach(listener => listener(event.id, payload))
    },
  })
  const relay: ViaRelay = {
    async call(request, input) {
      if (request.id === viaFetch.id) return fetches.fetchHead(base, input as never, caller) as never
      if (request.id === viaClose.id) return fetches.close((input as { stream: string }).stream, caller) as never
      throw new Error(`unexpected ${request.id}`)
    },
    on<P>(event: WireEvent<P>, listener: (payload: P) => void) {
      const heard = (name: string, payload: unknown) => name === event.id && listener(payload as P)
      listeners.add(heard)
      return () => void listeners.delete(heard)
    },
  }
  return viaTransport(relay, 'target-pc')
}

const signedIn = { authorization: 'Bearer session' }

test('a reply through a relay PC streams past the timeout', async () => {
  jest.useFakeTimers()
  const source = stream()
  const transport = throughRelay(() => new Response(source.readable))
  const opening = transport.fetch('/stream', { headers: signedIn, timeout: TIMEOUT_MS })
  await source.send('first')
  const reader = (await opening).body!.getReader()
  const read = async () => new TextDecoder().decode((await reader.read()).value)
  expect(await read()).toBe('first')
  for (const text of ['second', 'third']) {
    jest.advanceTimersByTime(TIMEOUT_MS - 1)
    await source.send(text)
    expect(await read()).toBe(text)
  }
  await source.end()
  expect((await reader.read()).done).toBe(true)
})

test('a reply through a relay PC that goes quiet fails and stops on the far PC', async () => {
  jest.useFakeTimers()
  const source = stream()
  const transport = throughRelay(() => new Response(source.readable))
  const opening = transport.fetch('/stream', { headers: signedIn, timeout: TIMEOUT_MS })
  await source.send('first')
  const reader = (await opening).body!.getReader()
  await reader.read()
  const stalled = reader.read()
  jest.advanceTimersByTime(TIMEOUT_MS)
  await expect(stalled).rejects.toThrow(/went quiet/)
  await source.cancelled
})

test('a relay PC only forwards requests that carry a session, besides pairing', async () => {
  const transport = throughRelay(() => new Response('received'))
  await expect(transport.fetch('/stream', { timeout: TIMEOUT_MS })).rejects.toThrow(/needs a session/)
})

test('viaFetch returns decoded body text and strips content-encoding for gzip and brotli upstream responses', async () => {
  const payloadText = 'compressed payload '.repeat(500)
  const payload = Buffer.from(payloadText)
  const gzipped = gzipSync(payload)
  const brotlied = brotliCompressSync(payload)
  const transport = throughRelay(request => {
    const pathname = new URL(request.url).pathname
    if (pathname === '/gzip') {
      return new Response(gzipped, {
        headers: { 'content-encoding': 'gzip', 'content-length': String(gzipped.byteLength), 'content-type': 'text/plain' },
      })
    }
    return new Response(brotlied, {
      headers: { 'content-encoding': 'br', 'content-length': String(brotlied.byteLength), 'content-type': 'text/plain' },
    })
  })

  const gzipReply = await transport.fetch('/gzip', { headers: signedIn, timeout: TIMEOUT_MS })
  expect(gzipReply.headers.get('content-encoding')).toBeNull()
  expect(gzipReply.headers.get('content-length')).toBeNull()
  expect(await gzipReply.text()).toBe(payloadText)

  const brReply = await transport.fetch('/br', { headers: signedIn, timeout: TIMEOUT_MS })
  expect(brReply.headers.get('content-encoding')).toBeNull()
  expect(brReply.headers.get('content-length')).toBeNull()
  expect(await brReply.text()).toBe(payloadText)
})

test('viaHttpRoute preserves compressed content-encoding and raw bytes for gzip upstream responses', async () => {
  const gzipped = gzipSync(Buffer.from('media payload '.repeat(200)))
  server = Bun.serve({
    port: 0,
    fetch: () =>
      new Response(gzipped, {
        headers: { 'content-encoding': 'gzip', 'content-length': String(gzipped.byteLength), 'content-type': 'text/plain' },
      }),
  })
  const base = `http://127.0.0.1:${server.port}`
  const route = viaHttpRoute(() => base)
  const url = new URL(`http://local${devicePaths.via}/target-pc${mediaPath}/clip.txt`)
  const reply = await route.handle({
    request: new Request(url, { headers: { 'accept-encoding': 'gzip' } }),
    url,
    caller: { device: 'browser', kind: 'browser' },
  } as Parameters<typeof route.handle>[0])
  expect(reply.headers.get('content-encoding')).toBe('gzip')
  expect(reply.headers.get('content-length')).toBe(String(gzipped.byteLength))
  expect(new Uint8Array(await reply.arrayBuffer())).toEqual(new Uint8Array(gzipped))
})

test('viaFetch slices large responses into bounded chunks', async () => {
  const large = new Uint8Array(300 * 1024)
  for (let index = 0; index < large.length; index++) large[index] = index & 0xff
  const chunkSizes: number[] = []
  const transport = throughRelay(
    () => new Response(large),
    chunk => {
      if ('data' in chunk) chunkSizes.push(Buffer.from(chunk.data, 'base64').byteLength)
    },
  )

  const reply = await transport.fetch('/large', { headers: signedIn, timeout: 5_000 })
  expect(new Uint8Array(await reply.arrayBuffer())).toEqual(large)
  expect(chunkSizes.length).toBeGreaterThanOrEqual(5)
  expect(Math.max(...chunkSizes)).toBeLessThanOrEqual(64 * 1024)
})

test('viaFetch propagates caller timeout to abort slow upstream responses', async () => {
  server = Bun.serve({
    port: 0,
    idleTimeout: 0,
    fetch: () => new Promise(() => {}),
  })
  const base = `http://127.0.0.1:${server.port}`
  const caller: Caller = { device: 'far-pc', kind: 'pc' }
  const fetches = forwardFetches({ tell: () => {} })
  await expect(fetches.fetchHead(base, { pc: 'target-pc', path: '/slow', headers: signedIn, timeout: 150 }, caller)).rejects.toThrow(/didn't answer in time/)
  fetches.closeAll()
})

test('forwardFetches pump idle read timeout aborts a stalled stream without viaClose', async () => {
  jest.useFakeTimers()
  const source = stream()
  const first = Promise.withResolvers<void>()
  const failed = Promise.withResolvers<string>()
  server = Bun.serve({ port: 0, idleTimeout: 0, fetch: () => new Response(source.readable) })
  const base = `http://127.0.0.1:${server.port}`
  const caller: Caller = { device: 'far-pc', kind: 'pc' }
  const fetches = forwardFetches({
    tell: (_, event, payload) => {
      if (event.id !== viaChunk.id) return
      const chunk = payload as RelayChunk
      if ('data' in chunk) first.resolve()
      if ('error' in chunk) failed.resolve(chunk.error)
    },
  })
  const opening = fetches.fetchHead(base, { pc: 'target-pc', path: '/stall', headers: signedIn, timeout: TIMEOUT_MS }, caller)
  await source.send('first')
  await opening
  await first.promise
  jest.advanceTimersByTime(TIMEOUT_MS)
  expect(await failed.promise).toContain('went quiet')
  await source.cancelled
  fetches.closeAll()
})

test('createStreams immediately aborts an in-flight open when the owner leaves', async () => {
  const tcp = Bun.listen({
    hostname: '127.0.0.1',
    port: 0,
    socket: { data() {} },
  })
  const caller: Caller = { device: 'far-pc', kind: 'pc' }
  const streams = createStreams({ tell: () => {} })
  const opening = streams.open(`http://127.0.0.1:${tcp.port}`, 'ticket', caller)
  streams.leave(caller)
  await expect(opening).rejects.toThrow(/disconnected/i)
  streams.closeAll()
  tcp.stop(true)
})
