import type { SessionInfo } from '@sand/chats/contract'
import type { Pcs, Wire } from '@sand/devices-contract'
import { snapshot } from '../src/cache/records'
import { fillThread } from '../src/cache/restore'
import { sessionOpen, sessionPage, sessionSince, type OpenedSession } from '@sand/server/contract'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createApp } from 'drydock'
import { threadChange, threadSelect, threadsChange } from '../src/contract'
import { stale } from '../src/threads/hello'
import { threadLoader } from '../src/threads/loading'
import { threadPages } from '../src/threads/pages'
import { hasOlder } from '../src/threads/path'
import { createThreads } from '../src/threads/service'
import { Store } from '../src/threads/store'

let frames: (() => void)[] = []

const flushFrames = () => {
  while (frames.length) {
    const batch = frames
    frames = []
    for (const run of batch) run()
  }
}

beforeAll(() => {
  const raf = (run: () => void) => frames.push(run)
  const caf = () => {}
  Object.assign(globalThis, {
    requestAnimationFrame: raf,
    cancelAnimationFrame: caf,
    window: {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      requestAnimationFrame: raf,
      cancelAnimationFrame: caf,
    },
  })
})

afterAll(() => {
  Reflect.deleteProperty(globalThis, 'requestAnimationFrame')
  Reflect.deleteProperty(globalThis, 'cancelAnimationFrame')
  Reflect.deleteProperty(globalThis, 'window')
})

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

test('stale does not set cursor from a single live entry on an unloaded thread', () => {
  const app = createApp()
  const store = new Store(app, 'pc-1')
  const thread = store.upsert(info('t-2', 'e-50'), 'pc-1')
  thread.entries.set('e-50', { id: 'e-50', session: 't-2', seq: 50, parent: 'e-49', at: 1, type: 'message', data: {} })
  expect(thread.loaded).toBe(false)

  stale(thread)
  expect(thread.cursor).toBeUndefined()

  thread.loaded = true
  stale(thread)
  expect(thread.cursor).toBe('e-50')
  expect(thread.loaded).toBe(false)
  store.dispose()
})

test('threadPages sets floor when older page does not return the missing parent', async () => {
  const app = createApp()
  const store = new Store(app, 'pc-1')
  const thread = store.upsert(info('t-3', 'e-2'), 'pc-1')
  thread.loaded = true
  thread.entries.set('e-2', { id: 'e-2', session: 't-3', seq: 2, parent: 'e-missing', at: 2, type: 'message', data: {} })

  const wire = {
    ready: () => true,
    call: (req: unknown) => {
      if (req === sessionPage) return Promise.resolve({ entries: [{ id: 'e-unrelated', session: 't-3', seq: 1, parent: null, at: 1, type: 'message', data: {} }], more: false })
      return Promise.resolve(undefined)
    },
  } as unknown as Wire

  const pages = threadPages(wire, store)
  expect(hasOlder(thread)).toBe(true)
  await pages.page('t-3')
  expect(thread.floor).toBe('e-2')
  expect(hasOlder(thread)).toBe(false)
  store.dispose()
})

test('disconnection immediately surfaces a retryable failure even before a summary arrives', async () => {
  const app = createApp()
  const store = new Store(app, 'pc-1')
  store.upsert(info('t-4', null), 'pc-1')

  const wire = {
    ready: () => false,
    call: () => Promise.reject(new Error('socket terminated')),
  } as unknown as Wire

  const loader = threadLoader(app, wire, store, () => undefined)
  await loader.load('t-4')
  expect(store.threads.get('t-4')?.failed).toBe('socket terminated')
  await loader.load('missing')
  expect(loader.failure('missing')).toBe('socket terminated')
  store.dispose()
})

test('switching chats and loading entries does not emit threadsChange when summary fields are unchanged', async () => {
  const app = createApp()
  const store = new Store(app, 'pc-1')
  store.upsert(info('t-5', 'e-1'), 'pc-1')
  flushFrames()

  const selected: (string | undefined)[] = []
  const changed: string[] = []
  let listEvents = 0
  app.on(threadSelect, id => void selected.push(id))
  app.on(threadChange, id => void changed.push(id))
  app.on(threadsChange, () => void listEvents++)

  const wire = {
    ready: () => true,
    hello: () => undefined,
    call: (req: unknown) => {
      if (req === sessionOpen) {
        const opened: OpenedSession = {
          info: info('t-5', 'e-1'),
          entries: [{ id: 'e-1', session: 't-5', seq: 1, parent: null, at: 1, type: 'message', data: { role: 'user', content: [] } }],
        }
        return Promise.resolve(opened)
      }
      return Promise.resolve(undefined)
    },
  } as unknown as Wire
  const pcs = {
    here: () => ({ id: 'pc-1' }),
    list: () => [],
  } as unknown as Pcs

  const threads = createThreads(app, wire, pcs, store, () => undefined)
  threads.show({ thread: 't-5' })
  flushFrames()
  expect(selected).toEqual(['t-5'])
  expect(listEvents).toBe(0)

  await threads.load('t-5')
  flushFrames()
  expect(changed).toContain('t-5')
  expect(listEvents).toBe(0)

  store.upsert({ ...info('t-5', 'e-1'), title: 'Renamed' }, 'pc-1')
  flushFrames()
  expect(listEvents).toBe(1)
  store.dispose()
})

test('a cached branch paints before the network responds and resumes from its own cursor', async () => {
  const store = new Store(createApp(), 'pc-1')
  const thread = store.upsert(info('chat', 'e-100'), 'pc-1')
  for (let seq = 1; seq <= 100; seq++) {
    const id = `e-${seq}`
    thread.entries.set(id, { id, session: 'chat', seq, parent: seq > 1 ? `e-${seq - 1}` : null, at: seq, type: 'message', data: {} })
  }
  thread.entries.set('fork', { id: 'fork', session: 'chat', seq: 101, parent: 'e-99', at: 101, type: 'message', data: {} })
  thread.loaded = true
  thread.complete = true
  const cached = snapshot(thread)!
  const app = createApp()
  const reopened = new Store(app, 'pc-1')
  const restored = reopened.upsert(info('chat', 'new-head'), 'pc-1')
  const requested = Promise.withResolvers<unknown>()
  const reply = Promise.withResolvers<OpenedSession>()
  const wire = {
    ready: () => true,
    call: (request: unknown, input: unknown) => {
      if (request !== sessionSince) return Promise.resolve(undefined)
      requested.resolve(input)
      return reply.promise
    },
  } as unknown as Wire
  const loader = threadLoader(app, wire, reopened, async () => fillThread(restored, cached))
  const loading = loader.load('chat')
  expect(await requested.promise).toEqual({ session: 'chat', after: 100 })
  expect(restored.entries.size).toBe(30)
  expect(restored.entries.has('fork')).toBe(false)
  expect(hasOlder(restored)).toBe(true)
  reply.resolve(opened('chat', 'new-head'))
  expect((await loading)?.entries.has('new-head')).toBe(true)
  store.dispose()
  reopened.dispose()
})
