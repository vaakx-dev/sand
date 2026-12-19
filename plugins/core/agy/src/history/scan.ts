import type { AppTurn } from '@sand/accounts/contract'
import { fileHistory, type Listed } from '@sand/app-plan'
import type { WorkerReply, WorkerRequest } from './worker'

const WORKER_URL = new URL('./worker.ts', import.meta.url).href

interface PendingCall {
  resolve(reply: WorkerReply | undefined): void
  reject(error: Error): void
}

class HistoryWorker {
  #worker?: Worker
  #nextId = 1
  #pending = new Map<number, PendingCall>()

  async list(folder: string | undefined, signal?: AbortSignal): Promise<Listed[]> {
    const reply = await this.#call({ type: 'list', id: this.#nextId++, folder }, signal)
    if (signal?.aborted) return []
    if (reply?.type === 'list') return reply.listed
    throw new Error('History worker returned an unexpected list reply')
  }

  async read(path: string, mtimeMs: number, signal?: AbortSignal): Promise<AppTurn[]> {
    const reply = await this.#call({ type: 'read', id: this.#nextId++, path, mtimeMs }, signal)
    if (signal?.aborted) return []
    if (reply?.type === 'read') return reply.turns
    throw new Error('History worker returned an unexpected read reply')
  }

  close() {
    this.#detach()
    this.#rejectAll(new Error('History worker closed'))
  }

  #fail(error: Error) {
    this.#detach()
    this.#rejectAll(error)
  }

  #detach() {
    const worker = this.#worker
    this.#worker = undefined
    if (!worker) return
    worker.onmessage = null
    worker.onerror = null
    worker.onmessageerror = null
    worker.terminate()
  }

  #rejectAll(error: Error) {
    if (!this.#pending.size) return
    const waiting = [...this.#pending.values()]
    this.#pending.clear()
    for (const entry of waiting) entry.reject(error)
  }

  #call(request: WorkerRequest, signal?: AbortSignal): Promise<WorkerReply | undefined> {
    if (signal?.aborted) return Promise.resolve(undefined)
    const worker = this.#ensureWorker()
    return new Promise<WorkerReply | undefined>((resolve, reject) => {
      const cleanup = () => signal?.removeEventListener('abort', onAbort)
      const onAbort = () => {
        if (!this.#pending.delete(request.id)) return
        this.#detach()
        this.#rejectAll(new Error('History worker aborted'))
        resolve(undefined)
      }
      this.#pending.set(request.id, {
        resolve: reply => {
          cleanup()
          resolve(reply)
        },
        reject: error => {
          cleanup()
          reject(error)
        },
      })
      signal?.addEventListener('abort', onAbort, { once: true })
      worker.postMessage(request)
    })
  }

  #ensureWorker(): Worker {
    if (this.#worker) return this.#worker
    const worker = new Worker(WORKER_URL)
    worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      const pending = this.#pending.get(data.id)
      if (!pending) return
      this.#pending.delete(data.id)
      if (!data.ok) pending.reject(new Error(data.message))
      else pending.resolve(data)
    }
    worker.onerror = event => {
      this.#fail(new Error(event.message || 'History worker failed'))
    }
    worker.onmessageerror = () => {
      this.#fail(new Error('History worker message could not be deserialized'))
    }
    this.#worker = worker
    return worker
  }
}

function agyHistory(folder?: string) {
  const worker = new HistoryWorker()
  return fileHistory<AppTurn[]>({
    list: signal => worker.list(folder, signal),
    read: ({ path, mtimeMs }, _grown, signal) => worker.read(path, mtimeMs, signal),
    turns: conversations => conversations.flat(),
    afterScan: () => worker.close(),
  })
}

export { agyHistory }
