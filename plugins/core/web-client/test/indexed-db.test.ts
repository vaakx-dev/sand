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

  await expect(transact('readonly', () => () => 'first')).rejects.toThrow('Cache is blocked')
  expect(await transact('readonly', () => () => 'recovered')).toBe('recovered')
  expect(opens).toBe(2)

  activeDb?.onclose?.()
  expect(await transact('readonly', () => () => 'reopened')).toBe('reopened')
  expect(opens).toBe(3)
})
