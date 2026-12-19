import { wireGzip } from '@sand/host-hub/contract'
import { expect, test } from 'bun:test'
import { openDirectSocket } from '../src/transport/direct/socket'

test('direct sockets decode negotiated gzip without reordering a following plain frame', async () => {
  const messages: string[] = []
  const done = Promise.withResolvers<void>()
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch(request, server) {
      if (new URL(request.url).searchParams.get('wire') === wireGzip && server.upgrade(request)) return
      return new Response(null, { status: 400 })
    },
    websocket: {
      open(socket) {
        socket.sendBinary(Bun.gzipSync('α'.repeat(2000)))
        socket.send('last')
      },
      message() {},
    },
  })
  try {
    const socket = await openDirectSocket(server.url.href, '/ws', {
      message(raw) {
        messages.push(raw)
        if (messages.length === 2) done.resolve()
      },
      closed: reason => done.reject(new Error(reason)),
    }, { timeout: 5000, signal: new AbortController().signal })
    await done.promise
    socket.close()
    expect(messages).toEqual(['α'.repeat(2000), 'last'])
  } finally {
    await server.stop(true)
  }
})
