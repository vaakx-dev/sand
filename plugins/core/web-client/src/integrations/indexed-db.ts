const name = 'sand-cache'
const version = 4
const stores = ['meta', 'threads', 'tails', 'entries', 'records'] as const

export type StoreName = (typeof stores)[number]
export type PickStore = (store: StoreName) => IDBObjectStore

let database: Promise<IDBDatabase> | undefined
let connected: IDBDatabase | undefined

const createStores = (db: IDBDatabase) => {
  for (const store of stores) if (!db.objectStoreNames.contains(store)) db.createObjectStore(store)
}

const drop = () => {
  database = undefined
  connected = undefined
}

const connect = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('No IndexedDB'))
    const opening = indexedDB.open(name, version)
    opening.onupgradeneeded = () => createStores(opening.result)
    opening.onerror = () => reject(opening.error)
    opening.onblocked = () => reject(new Error('Cache is blocked'))
    opening.onsuccess = () => {
      const db = opening.result
      db.onversionchange = () => {
        db.close()
        drop()
      }
      db.onclose = drop
      connected = db
      resolve(db)
    }
  })

const open = () =>
  (database ??= connect().catch(error => {
    drop()
    throw error
  }))

const begin = <T>(db: IDBDatabase, names: StoreName[], mode: IDBTransactionMode, run: (pick: PickStore) => () => T) =>
  new Promise<T>((resolve, reject) => {
    const tx = db.transaction(names, mode)
    try {
      const result = run(store => tx.objectStore(store))
      tx.oncomplete = () => {
        try {
          resolve(result())
        } catch (error) {
          reject(error)
        }
      }
    } catch (error) {
      tx.abort()
      reject(error)
    }
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('Cache write was aborted'))
  })

export const transact = <T>(names: StoreName[], mode: IDBTransactionMode, run: (pick: PickStore) => () => T) =>
  connected ? begin(connected, names, mode, run) : open().then(db => begin(db, names, mode, run))

export const under = (...prefix: string[]) => IDBKeyRange.bound(prefix, [...prefix, []])
