import { sampleRate } from '../audio'

interface Clip {
  id: string
  thread: string
  destination: 'local' | 'cloud'
  at: number
  samples: Float32Array
}

const MAX_BYTES = 128 * 1024 * 1024
const MAX_SAMPLES = sampleRate * 60 * 30
const STORE = 'clips'

class CaptureBuffer {
  readonly #parts: Float32Array[] = []
  #size = 0

  append(samples: Float32Array) {
    this.#parts.push(samples.slice())
    this.#size += samples.length
    return this.#size >= MAX_SAMPLES
  }

  take() {
    if (!this.#size) return
    const samples = new Float32Array(this.#size)
    let offset = 0
    for (const part of this.#parts) {
      samples.set(part, offset)
      offset += part.length
    }
    this.#size = 0
    this.#parts.length = 0
    return samples
  }
}

function clips(factory?: IDBFactory, maxBytes = MAX_BYTES) {
  const database = new Promise<IDBDatabase>((resolve, reject) => {
    const open = (factory ?? indexedDB).open('sand-voice', 1)
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore(STORE, { keyPath: 'id' })
      store.createIndex('age', ['at', 'thread', 'bytes'])
    }
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })

  async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore, done: (result: T) => void) => void) {
    const db = await database
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      let value: T
      tx.oncomplete = () => resolve(value)
      tx.onabort = () => reject(tx.error)
      run(tx.objectStore(STORE), result => { value = result })
    })
  }

  function scan(clip?: Clip) {
    return transaction<Pick<Clip, 'thread' | 'id'>[]>(clip ? 'readwrite' : 'readonly', (store, done) => {
      if (clip) store.put({ ...clip, bytes: clip.samples.byteLength })
      const rows = store.index('age').openKeyCursor(null, 'prev')
      const pending: Pick<Clip, 'thread' | 'id'>[] = []
      let bytes = 0
      rows.onsuccess = () => {
        const cursor = rows.result
        if (!cursor) return done(pending)
        const [, thread, size] = cursor.key as [number, string, number]
        bytes += size
        if (clip && (pending.length >= 10 || bytes > maxBytes)) store.delete(cursor.primaryKey)
        else pending.push({ thread, id: String(cursor.primaryKey) })
        cursor.continue()
      }
    })
  }

  return {
    scan,
    load: (id: string) => transaction<Clip | undefined>('readonly', (store, done) => {
      const read = store.get(id)
      read.onsuccess = () => done(read.result)
    }),
    remove: (id: string) => transaction<void>('readwrite', (store, done) => {
      store.delete(id)
      done()
    }),
    close: () => void database.then(db => db.close(), () => undefined),
  }
}

export { clips, CaptureBuffer, type Clip }
