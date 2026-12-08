import { brotliCompressSync, gzipSync } from 'node:zlib'
import { type ViaRelay, viaTransport } from '@sand/devices-connect'
import { devicePaths, type RelayChunk, viaChunk, viaClose, viaFetch } from '@sand/devices-contract'
import type { Caller, WireEvent } from '@sand/host-hub/contract'
import { mediaPath } from '@sand/media/contract'
import { afterEach, expect, test } from 'bun:test'
import { forwardFetches } from '../src/forward/fetch'
import { viaHttpRoute } from '../src/forward/http'
import { createStreams } from '../src/forward/streams'

const TIMEOUT_MS = 300
const GAP_MS = 100

let server: ReturnType<typeof Bun.serve> | undefined
let cancelled = false

afterEach(() => {
  server?.stop(true)
  cancelled = false
})

const chunks = (count: number, gapMs: (index: number) => number) => {
  const encoder = new TextEncoder()
  let sent = 0
  return new ReadableStream<Uint8Array>({
    async pull(out) {
      await Bun.sleep(gapMs(sent))
      out.enqueue(encoder.encode(`chunk ${sent++}\n`))
      if (sent === count) out.close()
    },
    cancel() {
      cancelled = true
    },
  })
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
  const transport = throughRelay(() => new Response(chunks(8, () => GAP_MS)))
  const response = await transport.fetch('/stream', { headers: signedIn, timeout: TIMEOUT_MS })
  const reader = response.body!.getReader()
  const first = await reader.read()
  expect(new TextDecoder().decode(first.value)).toBe('chunk 0\n')
  let rest = ''
  for (let read = await reader.read(); !read.done; read = await reader.read()) rest += new TextDecoder().decode(read.value)
  expect(rest.split('\n')).toHaveLength(8)
})

test('a reply through a relay PC that goes quiet fails and stops on the far PC', async () => {
  const transport = throughRelay(() => new Response(chunks(8, index => (index === 2 ? TIMEOUT_MS * 10 : GAP_MS))))
  const response = await transport.fetch('/stream', { headers: signedIn, timeout: TIMEOUT_MS })
  await expect(response.text()).rejects.toThrow(/went quiet/)
  await Bun.sleep(TIMEOUT_MS)
  expect(cancelled).toBe(true)
})

test('a relay PC only forwards requests that carry a session, besides pairing', async () => {
  const transport = throughRelay(() => new Response(chunks(1, () => 0)))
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
  const started = Date.now()
  await expect(fetches.fetchHead(base, { pc: 'target-pc', path: '/slow', headers: signedIn, timeout: 150 }, caller)).rejects.toThrow(/didn't answer in time/)
  expect(Date.now() - started).toBeLessThan(1000)
  fetches.closeAll()
})

test('forwardFetches pump idle read timeout aborts a stalled stream without viaClose', async () => {
  const chunksSeen: RelayChunk[] = []
  server = Bun.serve({
    port: 0,
    idleTimeout: 0,
    fetch: () => new Response(chunks(4, index => (index === 1 ? 5_000 : 10))),
  })
  const base = `http://127.0.0.1:${server.port}`
  const caller: Caller = { device: 'far-pc', kind: 'pc' }
  const fetches = forwardFetches({
    tell: (_, event, payload) => {
      if (event.id === viaChunk.id) chunksSeen.push(payload as RelayChunk)
    },
  })
  await fetches.fetchHead(base, { pc: 'target-pc', path: '/stall', headers: signedIn, timeout: 150 }, caller)
  await Bun.sleep(400)
  expect(chunksSeen.some(chunk => 'error' in chunk)).toBe(true)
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
  const started = Date.now()
  const opening = streams.open(`http://127.0.0.1:${tcp.port}`, 'ticket', caller)
  streams.leave(caller)
  await expect(opening).rejects.toThrow(/disconnected/i)
  expect(Date.now() - started).toBeLessThan(500)
  streams.closeAll()
  tcp.stop(true)
})
