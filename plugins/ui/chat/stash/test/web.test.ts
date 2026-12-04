import { wire, wireHello, type Wire, type WireListener } from '@sand/devices-contract'
import type { Request, WireEvent } from '@sand/host-hub/contract'
import { kit, type Kit } from '@sand/ui-kit/contract'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createApp } from 'drydock'
import type { Entry } from '../src/contract'
import stashWeb from '../src/web/index'

const realNow = performance.now
let timeouts: (() => void)[] = []
let idles: (() => void)[] = []

beforeAll(() => {
  performance.now = () => 5000
  Object.assign(globalThis, {
    window: {
      matchMedia: () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
      setTimeout: (callback: () => void) => {
        timeouts.push(callback)
        return timeouts.length
      },
      clearTimeout: () => {},
      requestIdleCallback: (callback: () => void) => {
        idles.push(callback)
        return idles.length
      },
      cancelIdleCallback: () => {},
    },
  })
})

afterAll(() => {
  performance.now = realNow
  Reflect.deleteProperty(globalThis, 'window')
})

const flushIdle = async () => {
  for (const callback of timeouts.splice(0)) callback()
  for (const callback of idles.splice(0)) callback()
  await Promise.resolve()
}

const fakeWire = () => {
  const listeners = new Map<string, WireListener<unknown>[]>()
  const calls: string[] = []
  let entries: Entry[] = []
  const service: Wire = {
    ready: () => true,
    call: <I, O>(request: Request<I, O>) => {
      calls.push(request.id)
      return Promise.resolve(entries as O)
    },
    on: <P>(event: WireEvent<P>, listener: WireListener<P>) => {
      listeners.set(event.id, [...(listeners.get(event.id) ?? []), listener as WireListener<unknown>])
      return () => {}
    },
    hello: () => undefined,
    fetch: () => Promise.reject(new Error('no fetch')),
    url: path => path,
  }
  return { service, calls, setEntries: (next: Entry[]) => void (entries = next) }
}

test('stash-web defers stash.list to idle on initial load and refreshes again on reconnect wireHello', async () => {
  timeouts = []
  idles = []
  const app = createApp()
  const { service, calls, setEntries } = fakeWire()
  setEntries([{ id: 's1', text: 'first', content: [], chat: 'Chat', at: 1 }])
  app.provide(wire, service)
  app.provide(kit, {} as Kit)
  app.plugin(stashWeb)
  await app.settled()

  expect(calls).toEqual([])
  await flushIdle()
  expect(calls).toEqual(['stash.list'])

  setEntries([{ id: 's2', text: 'missed while offline', content: [], chat: 'Chat', at: 2 }])
  app.emit(wireHello)
  expect(calls).toEqual(['stash.list'])

  await flushIdle()
  expect(calls).toEqual(['stash.list', 'stash.list'])
  await app.dispose()
})
