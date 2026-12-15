import { afterEach, expect, jest, test } from 'bun:test'
import { settle } from '../src/settle'
import type { Call } from '../src/tabs'

afterEach(() => jest.useRealTimers())

const throttledPage: Call = async <T>(method: string) => {
  if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main' } } } as T
  if (method === 'Page.createIsolatedWorld') return { executionContextId: 1 } as T
  return new Promise<T>(() => {})
}

test('settles within its budget when the page never answers a paint probe', async () => {
  jest.useFakeTimers()
  const settling = settle({ current: async () => throttledPage, loaded: async () => {} })
  jest.advanceTimersByTime(300)
  await new Promise<void>(resolve => setImmediate(resolve))
  jest.advanceTimersByTime(3000)
  await new Promise<void>(resolve => setImmediate(resolve))
  jest.advanceTimersByTime(100)
  await expect(settling).resolves.toBeUndefined()
})
