import type { Wire } from '@sand/devices-contract'
import { collectScope, disposeAll } from '@sand/reactive'
import { expect, jest, test } from 'bun:test'
import { createApp } from 'drydock'
import { liveStatus } from '../src/web/live'

test('Git watches suspend in the background and renew once on return', async () => {
  jest.useFakeTimers()
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  Object.assign(globalThis, { document: page })
  const ctx = createApp()
  const requests: unknown[] = []
  const wire: Wire = {
    ready: () => true,
    call(request, input) {
      requests.push({ type: request.id, input })
      return new Promise(() => {})
    },
    hello: () => undefined,
    on: () => () => {},
    fetch: () => Promise.reject(new Error('no fetch')),
    url: path => path,
  }
  const git = liveStatus(ctx, wire)
  const { scope } = collectScope(() => git.status('home', '/notes'))
  const watch = { type: 'git.watch', input: { cwd: '/notes' } }
  try {
    page.visibilityState = 'hidden'
    page.dispatchEvent(new Event('visibilitychange'))
    jest.advanceTimersByTime(6 * 60_000)
    expect(requests).toEqual([watch])
    page.visibilityState = 'visible'
    page.dispatchEvent(new Event('visibilitychange'))
    expect(requests).toEqual([watch, watch])
    jest.advanceTimersByTime(2 * 60_000)
    expect(requests).toEqual([watch, watch, watch])
  } finally {
    disposeAll(scope)
    await ctx.dispose()
    Reflect.deleteProperty(globalThis, 'document')
    jest.useRealTimers()
  }
})
