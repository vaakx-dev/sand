import type { SessionInfo } from '@sand/chats/contract'
import type { Wire } from '@sand/devices-contract'
import { sessionOpen, type OpenedSession } from '@sand/server/contract'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createApp } from 'drydock'
import { threadLoader } from '../src/threads/loading'
import { Store } from '../src/threads/store'

beforeAll(() => {
  Object.assign(globalThis, {
    window: {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
    },
  })
})

afterAll(() => Reflect.deleteProperty(globalThis, 'window'))

const info = (id: string, head: string | null): SessionInfo => ({
  id,
  created: 1,
  cwd: '/work',
  project: null,
  head,
  kind: 'thread',
  parent: null,
  origin: null,
  title: 'Chat',
  talked: 1,
  seen: true,
  pinned: false,
  archived: null,
  snoozed: null,
  position: null,
})

const opened = (id: string, head: string): OpenedSession => ({
  info: info(id, head),
  entries: [{ id: head, session: id, seq: 1, parent: null, at: 1, type: 'message', data: { role: 'user', content: [{ type: 'text', text: 'hi' }] } }],
  partial: false,
})

test('reconnect bumps epoch so a fresh load runs instead of joining a hung pre-reconnect load', async () => {
  const app = createApp()
  const store = new Store(app, 'pc-1')
  store.upsert(info('t-1', null), 'pc-1')

  const calls: Array<{ resolve: (value: OpenedSession) => void; reject: (error: Error) => void }> = []
  const wire = {
    ready: () => true,
    call: (req: unknown) => {
      if (req !== sessionOpen) return Promise.resolve(undefined)
      const deferred = Promise.withResolvers<OpenedSession>()
      calls.push(deferred)
      return deferred.promise
    },
  } as unknown as Wire

  const loader = threadLoader(app, wire, store, () => undefined)

  const staleLoad = loader.load('t-1')
  expect(calls.length).toBe(1)

  loader.reconnect('pc-1')
  const freshLoad = loader.load('t-1')
  expect(calls.length).toBe(2)

  calls[1]!.resolve(opened('t-1', 'e-fresh'))
  await freshLoad
  expect(store.threads.get('t-1')?.loaded).toBe(true)
  expect(store.threads.get('t-1')?.entries.has('e-fresh')).toBe(true)

  calls[0]!.reject(new Error('old socket timed out'))
  await staleLoad
  expect(store.threads.get('t-1')?.failed).toBeUndefined()
  expect(store.threads.get('t-1')?.loaded).toBe(true)
  store.dispose()
})
