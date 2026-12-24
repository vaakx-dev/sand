import { maxChunkSamples, sampleRate } from '../audio'

interface Clip {
  id: string
  thread: string
  destination: 'local' | 'cloud'
  at: number
  parts?: Int16Array[]
  samples?: Float32Array
}

const MAX_BYTES = 64 * 1024 * 1024
const MAX_SAMPLES = sampleRate * 60 * 30
const STORE = 'clips'

function toInt16(value: number) {
  return Math.max(-32768, Math.min(32767, Math.round(value * 32768)))
}

function clipBytes(clip: Clip) {
  if (clip.parts) return clip.parts.reduce((sum, part) => sum + part.byteLength, 0)
  return clip.samples?.byteLength ?? 0
}

function clipSampleCount(clip: Clip) {
  if (clip.parts) return clip.parts.reduce((sum, part) => sum + part.length, 0)
  return clip.samples?.length ?? 0
}

function clipParts(clip: Clip): Int16Array[] {
  if (clip.parts) return clip.parts
  if (!clip.samples?.length) return []
  const parts: Int16Array[] = []
  for (let offset = 0; offset < clip.samples.length; offset += maxChunkSamples) {
    const slice = clip.samples.subarray(offset, offset + maxChunkSamples)
    const block = new Int16Array(slice.length)
    for (let index = 0; index < slice.length; index++) block[index] = toInt16(slice[index]!)
    parts.push(block)
  }
  return parts
}

class CaptureBuffer {
  readonly #parts: Int16Array[] = []
  #current = new Int16Array(maxChunkSamples)
  #used = 0
  #size = 0

  hasAudio() {
    return this.#size > 0
  }

  append(samples: Float32Array) {
    for (const value of samples) {
      this.#current[this.#used++] = toInt16(value)
      if (this.#used === this.#current.length) {
        this.#parts.push(this.#current)
        this.#current = new Int16Array(maxChunkSamples)
        this.#used = 0
      }
    }
    this.#size += samples.length
    return this.#size >= MAX_SAMPLES
  }

  take() {
    if (!this.#size) return
    if (this.#used) {
      this.#parts.push(this.#current.slice(0, this.#used))
      this.#used = 0
    }
    const parts = this.#parts.splice(0, this.#parts.length)
    this.#size = 0
    return parts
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
      if (clip) store.put({ ...clip, bytes: clipBytes(clip) })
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

export { CaptureBuffer, clipBytes, clipParts, clipSampleCount, clips, type Clip }
