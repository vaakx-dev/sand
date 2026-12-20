import { pcHello, type Wire, type Pcs } from '@sand/devices-contract'
import { createApp } from 'drydock'
import { createCache } from '../src/cache/service'
import { Store } from '../src/threads/store'
import { afterEach, expect, test } from 'bun:test'
import { transact } from '../src/integrations/indexed-db'

const originalIndexedDB = globalThis.indexedDB

afterEach(() => {
  Object.defineProperty(globalThis, 'indexedDB', { value: originalIndexedDB, configurable: true, writable: true })
})

test('transact recovers after an initial open failure and after browser db.onclose eviction', async () => {
  let opens = 0
  let activeDb: { onclose?: () => void; onversionchange?: () => void; close: () => void; transaction: () => unknown } | undefined

  const fakeIdb = {
    open() {
      opens++
      const req: Record<string, unknown> = {}
      queueMicrotask(() => {
        if (opens === 1) {
          ;(req.onblocked as (() => void) | undefined)?.()
          return
        }
        const db = {
          objectStoreNames: [],
          close() {},
          transaction() {
            const tx: Record<string, unknown> = {
              objectStore: () => ({}),
            }
            queueMicrotask(() => (tx.oncomplete as (() => void) | undefined)?.())
            return tx
          },
        }
        activeDb = db
        req.result = db
        ;(req.onsuccess as (() => void) | undefined)?.()
      })
      return req
    },
  }

  Object.defineProperty(globalThis, 'indexedDB', { value: fakeIdb, configurable: true, writable: true })

  await expect(transact(['meta'], 'readonly', () => () => 'first')).rejects.toThrow('Cache is blocked')
  expect(await transact(['meta'], 'readonly', () => () => 'recovered')).toBe('recovered')
  expect(opens).toBe(2)

  activeDb?.onclose?.()
  expect(await transact(['meta'], 'readonly', () => () => 'reopened')).toBe('reopened')
  expect(opens).toBe(3)
  activeDb?.onclose?.()
})

function cacheFixture({ blockOpen = false, abortWrites = false } = {}) {
  const app = createApp()
  const store = new Store(app, 'home')
  const info = {
    updated: 1, messages: 1, id: 'chat', created: 1, cwd: '', project: null, head: 'entry', kind: 'thread' as const,
    parent: null, origin: null, title: 'Older title', talked: 1, seen: true, pinned: false, archived: null, snoozed: null, position: null,
  }
  const meta = { opened: {}, synced: {}, bytes: { chat: 100 } }
  const tail = { tail: { cursor: 'entry' }, entries: [{ id: 'entry', session: 'chat', parent: null, at: 1, seq: 1, type: 'message', data: {} }] }
  const data = new Map<string, unknown>([['meta', meta], ['threads', [{ device: 'home', info }]], ['tails', tail]])
  const browser = Object.assign(new EventTarget(), { setTimeout, clearTimeout })
  const scopes: string[][] = []
  const writes: string[][] = []
  const db = {
    onclose: undefined as (() => void) | undefined,
    transaction(names: string[], mode: string) {
      scopes.push(names.sort())
      const changes = new Map<string, unknown>()
      if (mode === 'readwrite') writes.push(names)
      const tx = {
        objectStore(name: string) {
          const read = () => ({ result: data.get(name) })
          return { get: read, getAll: read, getAllKeys: () => ({ result: ['home'] }), put: (value: unknown) => changes.set(name, value), delete: () => changes.set(name, undefined) }
        },
        oncomplete: undefined as (() => void) | undefined,
        onabort: undefined as (() => void) | undefined,
      }
      queueMicrotask(() => {
        if (abortWrites && mode === 'readwrite') return tx.onabort?.()
        for (const [key, value] of changes) data.set(key, value)
        tx.oncomplete?.()
      })
      return tx
    },
  }
  const indexedDB = { open() {
    const req = { result: db, onsuccess: undefined as (() => void) | undefined, onblocked: undefined as (() => void) | undefined }
    queueMicrotask(() => {
      if (!blockOpen) return req.onsuccess?.()
      blockOpen = false
      req.onblocked?.()
    })
    return req
  } }
  const globals = { window: browser, location: { search: '' }, indexedDB, IDBKeyRange: { bound() {} } }
  const saved = Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis, globals)
  const pcs = { list: () => [] } as unknown as Pcs
  const wire = { hello: () => undefined } as unknown as Wire
  const cache = createCache(app, store, wire, pcs)
  const hello = () => app.emit(pcHello, 'home', false)
  async function flush() {
    browser.dispatchEvent(new Event('pagehide'))
    await Bun.sleep(0)
  }
  async function dispose() {
    store.dispose()
    await app.dispose()
    db.onclose?.()
    for (const key of Object.keys(globals)) {
      const descriptor = saved[key]
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
  return { cache, data, store, info, tail, scopes, writes, hello, flush, [Symbol.asyncDispose]: dispose }
}

test('hello before restore preserves the indexed tail and failed autosaves do not block a foreground open', async () => {
  await using fixture = cacheFixture({ abortWrites: true })
  const { cache, store, info, scopes, writes, hello, flush, tail } = fixture
  hello()
  const thread = store.upsert({ ...info, title: 'Current title' }, 'home')
  await cache.ready
  await flush()
  await flush()
  expect(writes).toHaveLength(2)
  expect(scopes).toEqual([['meta', 'threads'], ['meta', 'threads'], ['meta', 'threads']])
  await cache.hydrate('chat')
  expect(scopes.at(-1)).toEqual(['tails'])
  expect(thread.info.title).toBe('Current title')
  expect(thread.entries.get('entry')).toEqual(tail.entries[0])
})

test('opening a modern cached chat updates recency without locking either transcript store', async () => {
  await using fixture = cacheFixture()
  const { cache, store, data, writes, flush } = fixture
  await cache.ready
  await cache.hydrate('chat')
  await cache.hydrate('missing')
  await flush()
  expect(store.threads.get('chat')?.cursor).toBe('entry')
  expect(writes).toEqual([['meta']])
  expect(data.get('meta')).toEqual({ opened: { chat: expect.any(Number) }, synced: {}, bytes: { chat: 100 } })
})

test('hello after a blocked boot resumes both thread and device persistence', async () => {
  await using fixture = cacheFixture({ blockOpen: true })
  const { cache, store, info, data, hello, flush } = fixture
  await cache.ready
  cache.device.records<string>('display').write('theme', 'dark')
  hello()
  store.upsert({ ...info, title: 'Recovered' }, 'home')
  await Bun.sleep(0)
  await flush()
  expect(data.get('threads')).toMatchObject({ device: 'home', info: { title: 'Recovered' } })
  expect(data.get('records')).toBe('dark')
  expect(data.get('meta')).toMatchObject({ bytes: { chat: 100 } })
})
