import { viaClose, viaOpen, viaSend } from '@sand/devices-contract'
import { expect, test } from 'bun:test'
import { decodeBase64, encodeBase64 } from '../src/transport/via/base64'
import type { ViaRelay } from '../src/transport/via/relay'
import { openViaSocket } from '../src/transport/via/socket'

const controlledRelay = () => {
  const drain = Promise.withResolvers<void>()
  const closed = Promise.withResolvers<void>()
  const received: string[] = []
  const order: string[] = []
  const relay: ViaRelay = {
    async call(request, input) {
      if (request.id === viaOpen.id) return { stream: 'stream-1' } as never
      if (request.id === viaSend.id) {
        const { data } = input as { stream: string; data: string }
        received.push(data)
        order.push(`send:${data}`)
        await drain.promise
        return undefined as never
      }
      if (request.id === viaClose.id) {
        order.push('close')
        closed.resolve()
        return undefined as never
      }
      throw new Error(`unexpected ${request.id}`)
    },
    on: () => () => {},
  }
  return { relay, received, order, drain: drain.resolve, closed: closed.promise }
}

test('via socket pipelines concurrent sends in FIFO order and drains before close', async () => {
  const { relay, received, order, drain, closed } = controlledRelay()
  const controller = new AbortController()
  const socket = await openViaSocket({
    relay,
    pc: 'far-pc',
    path: '/socket?ticket=tok',
    handlers: { message: () => {}, closed: () => {} },
    init: { timeout: 5_000, signal: controller.signal },
  })

  const frames = ['first', 'second', 'third']
  for (const frame of frames) socket.send(frame)
  socket.close()

  expect(received).toEqual(frames)
  expect(order).not.toContain('close')
  drain()
  await closed
  expect(order).toEqual([...frames.map(frame => `send:${frame}`), 'close'])
})

test('base64 encode and decode round-trip empty, full byte range, and multi-chunk buffers', () => {
  const empty = new Uint8Array(0)
  expect(decodeBase64(encodeBase64(empty))).toEqual(empty)

  const allBytes = Uint8Array.from({ length: 256 }, (_, value) => value)
  expect(decodeBase64(encodeBase64(allBytes))).toEqual(allBytes)

  const large = new Uint8Array(100_000)
  for (let index = 0; index < large.length; index++) large[index] = (index * 31) & 0xff
  const encoded = encodeBase64(large)
  expect(decodeBase64(encoded)).toEqual(large)
})
