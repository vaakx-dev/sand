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

test('hello before restore preserves the indexed tail and failed autosaves do not block a foreground open', async () => {
  const app = createApp()
  const store = new Store(app, 'home')
  const info = {
    id: 'chat', created: 1, updated: 1, messages: 1, cwd: '', project: null, head: 'entry', kind: 'thread' as const,
    parent: null, origin: null, title: 'Older title', talked: 1, seen: true, pinned: false, archived: null, snoozed: null, position: null,
  }
  const meta = { opened: {}, synced: {}, bytes: { chat: 100 } }
  const tail = { tail: { cursor: 'entry' }, entries: [{ id: 'entry', session: 'chat', parent: null, at: 1, seq: 1, type: 'message', data: {} }] }
  const data = new Map<string, unknown>([['meta', meta], ['threads', [{ device: 'home', info }]], ['tails', tail]])
  const browser = Object.assign(new EventTarget(), { setTimeout, clearTimeout })
  const scopes: string[][] = []
  let failures = 0
  const db = {
    onclose: undefined as (() => void) | undefined,
    transaction(names: string[], mode: string) {
      scopes.push(names.sort())
      const tx = {
        objectStore(name: string) {
          const read = () => ({ result: data.get(name) })
          return { get: read, getAll: read, getAllKeys: () => ({ result: ['home'] }), put() {}, delete: () => data.delete(name) }
        },
        oncomplete: undefined as (() => void) | undefined,
        onabort: undefined as (() => void) | undefined,
      }
      queueMicrotask(() => {
        if (mode === 'readwrite') {
          failures++
          tx.onabort?.()
        } else tx.oncomplete?.()
      })
      return tx
    },
  }
  const indexedDB = { open() {
    const req = { result: db, onsuccess: undefined as (() => void) | undefined }
    queueMicrotask(() => req.onsuccess?.())
    return req
  } }
  const globals = { window: browser, location: { search: '' }, indexedDB, IDBKeyRange: { bound() {} } }
  const saved = Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis, globals)
  try {
    const pcs = { list: () => [] } as unknown as Pcs
    const wire = { hello: () => undefined } as unknown as Wire
    const cache = createCache(app, store, wire, pcs)
    app.emit(pcHello, 'home', false)
    const thread = store.upsert({ ...info, title: 'Current title' }, 'home')
    await cache.ready
    for (let attempt = 0; attempt < 2; attempt++) {
      browser.dispatchEvent(new Event('pagehide'))
      await Bun.sleep(0)
    }
    expect(failures).toBe(2)
    expect(scopes).toEqual([['meta', 'threads'], ['meta', 'threads'], ['meta', 'threads']])
    await cache.hydrate('chat')
    expect(scopes.at(-1)).toEqual(['tails'])
    expect(thread.info.title).toBe('Current title')
    expect(thread.entries.get('entry')).toEqual(tail.entries[0])
  } finally {
    store.dispose()
    await app.dispose()
    db.onclose?.()
    for (const key of Object.keys(globals)) {
      const descriptor = saved[key]
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
