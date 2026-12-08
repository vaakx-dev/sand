import type { Runtimes } from '@sand/host-runtimes/contract'
import { expect, test } from 'bun:test'
import { createProxy } from '../src/proxy'

test('proxy caps runtimes.wait to a short window and returns retryable 503 when no runtime starts', async () => {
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
  const proxy = createProxy(runtimes)
  const reply = await proxy(new Request('http://127.0.0.1:4317/index.html'), undefined)

  expect(waited).toHaveLength(1)
  expect(waited[0]).toBeGreaterThan(0)
  expect(waited[0]).toBeLessThanOrEqual(8_000)
  expect(reply.status).toBe(503)
  expect(reply.headers.get('retry-after')).toBe('2')
})
