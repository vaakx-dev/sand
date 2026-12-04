import { viaClose, viaFrame, viaOpen, viaSend } from '@sand/devices-contract'
import type { WireEvent } from '@sand/host-hub/contract'
import { expect, test } from 'bun:test'
import { decodeBase64, encodeBase64 } from '../src/transport/via/base64'
import type { ViaRelay } from '../src/transport/via/relay'
import { openViaSocket } from '../src/transport/via/socket'

const RTT_MS = 50
const CONCURRENT_FRAMES = 10

const delayedRelay = (rttMs: number) => {
  const received: string[] = []
  const order: string[] = []
  let active = 0
  let peak = 0
  const listeners = new Set<(name: string, payload: unknown) => void>()

  const relay: ViaRelay = {
    async call(request, input) {
      if (request.id === viaOpen.id) return { stream: 'stream-1' } as never
      if (request.id === viaSend.id) {
        const { data } = input as { stream: string; data: string }
        active++
        if (active > peak) peak = active
        received.push(data)
        order.push(`send:${data}`)
        await Bun.sleep(rttMs)
        active--
        return undefined as never
      }
      if (request.id === viaClose.id) {
        order.push('close')
        return undefined as never
      }
      throw new Error(`unexpected ${request.id}`)
    },
    on<P>(event: WireEvent<P>, listener: (payload: P) => void) {
      const heard = (name: string, payload: unknown) => name === event.id && listener(payload as P)
      listeners.add(heard)
      return () => void listeners.delete(heard)
    },
  }

  return {
    relay,
    received,
    order,
    peak: () => peak,
    emitClosed: (reason: string) => listeners.forEach(listener => listener(viaFrame.id, { stream: 'stream-1', closed: reason })),
  }
}

test('via socket pipelines concurrent sends in one RTT in FIFO order and drains before close', async () => {
  const { relay, received, order, peak } = delayedRelay(RTT_MS)
  const controller = new AbortController()
  const socket = await openViaSocket({
    relay,
    pc: 'far-pc',
    path: '/socket?ticket=tok',
    handlers: { message: () => {}, closed: () => {} },
    init: { timeout: 5_000, signal: controller.signal },
  })

  const frames = Array.from({ length: CONCURRENT_FRAMES }, (_, index) => `frame-${index}`)
  const started = performance.now()
  for (const frame of frames) socket.send(frame)
  socket.close()

  while (!order.includes('close')) await Bun.sleep(5)
  const elapsedMs = performance.now() - started

  expect(received).toEqual(frames)
  expect(order).toEqual([...frames.map(frame => `send:${frame}`), 'close'])
  expect(peak()).toBe(CONCURRENT_FRAMES)
  expect(elapsedMs).toBeLessThan(RTT_MS * 4)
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
