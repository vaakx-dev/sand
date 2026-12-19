import type { SocketHandlers } from '@sand/devices-contract'
import { wireGzip } from '@sand/host-hub/contract'
import { expect, spyOn, test } from 'bun:test'
import { decodeGzip, openDirectSocket } from '../src/transport/direct/socket'

async function exchange(binary: Uint8Array<ArrayBuffer>, handlers: SocketHandlers, done: Promise<void>) {
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch(request, server) {
      if (new URL(request.url).searchParams.get('wire') === wireGzip && server.upgrade(request)) return
      return new Response(null, { status: 400 })
    },
    websocket: {
      open(socket) {
        socket.sendBinary(binary)
        socket.send('last')
      },
      message() {},
    },
  })
  try {
    const socket = await openDirectSocket(server.url.href, '/ws', handlers, { timeout: 5000, signal: new AbortController().signal })
    await done
    socket.close()
  } finally {
    await server.stop(true)
  }
}

test('direct sockets decode negotiated gzip without reordering a following plain frame', async () => {
  const messages: string[] = []
  const done = Promise.withResolvers<void>()
  await exchange(Bun.gzipSync('α'.repeat(2000)), {
    message(raw) {
      messages.push(raw)
      if (messages.length === 2) done.resolve()
    },
    closed: reason => done.reject(new Error(reason)),
  }, done.promise)
  expect(messages).toEqual(['α'.repeat(2000), 'last'])
})

test('corrupt gzip closes the socket without delivering following frames', async () => {
  const done = Promise.withResolvers<void>()
  const messages: string[] = []
  let reason = ''
  await exchange(new Uint8Array([1, 2, 3]), {
    message: raw => messages.push(raw),
    closed(value) { reason = value; done.resolve() },
  }, done.promise)
  expect(reason).toBe('Unreadable socket message')
  expect(messages).toEqual([])
})

test('the expanded limit counts UTF-8 bytes across chunks rather than compressed bytes or characters', async () => {
  const text = 'αβγ'.repeat(40000)
  const compressed = Bun.gzipSync(text).slice().buffer
  const bytes = Buffer.byteLength(text)
  expect(await decodeGzip(compressed, bytes)).toBe(text)
  await expect(decodeGzip(compressed, bytes - 1)).rejects.toThrow('exceeds payload limit')
})

test('a consumer failure is reported without closing the decoder or blocking the next frame', async () => {
  using errors = spyOn(globalThis, 'reportError').mockImplementation(() => {})
  const done = Promise.withResolvers<void>()
  const failure = new Error('consumer failed')
  await exchange(Bun.gzipSync('first'), {
    message(raw) {
      if (raw === 'first') throw failure
      if (raw === 'last') done.resolve()
    },
    closed: reason => done.reject(new Error(reason)),
  }, done.promise)
  expect(errors).toHaveBeenCalledWith(failure)
})
