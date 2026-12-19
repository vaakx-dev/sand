import type { AppTurn } from '@sand/accounts/contract'
import { fileHistory, type Listed } from '@sand/app-plan'
import type { WorkerReply, WorkerRequest } from './worker'

const WORKER_URL = new URL('./worker.ts', import.meta.url).href

class HistoryWorker {
  #worker?: Worker
  #nextId = 1
  #pending = new Map<number, (reply: WorkerReply | undefined) => void>()

  async list(folder: string | undefined, signal?: AbortSignal): Promise<Listed[]> {
    const reply = await this.#call({ type: 'list', id: this.#nextId++, folder }, signal)
    return reply?.type === 'list' ? reply.listed : []
  }

  async read(path: string, mtimeMs: number, signal?: AbortSignal): Promise<AppTurn[]> {
    const reply = await this.#call({ type: 'read', id: this.#nextId++, path, mtimeMs }, signal)
    return reply?.type === 'read' ? reply.turns : []
  }

  close() {
    const worker = this.#worker
    this.#worker = undefined
    if (worker) {
      worker.onmessage = null
      worker.onerror = null
      worker.terminate()
    }
    if (!this.#pending.size) return
    const waiting = [...this.#pending.values()]
    this.#pending.clear()
    for (const resolve of waiting) resolve(undefined)
  }

  #call(request: WorkerRequest, signal?: AbortSignal): Promise<WorkerReply | undefined> {
    if (signal?.aborted) return Promise.resolve(undefined)
    const worker = this.#ensureWorker()
    return new Promise<WorkerReply | undefined>(resolve => {
      const onAbort = () => {
        if (!this.#pending.delete(request.id)) return
        this.close()
        resolve(undefined)
      }
      const done = (reply: WorkerReply | undefined) => {
        signal?.removeEventListener('abort', onAbort)
        resolve(reply)
      }
      this.#pending.set(request.id, done)
      signal?.addEventListener('abort', onAbort, { once: true })
      worker.postMessage(request)
    })
  }

  #ensureWorker(): Worker {
    if (this.#worker) return this.#worker
    const worker = new Worker(WORKER_URL)
    worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      const resolve = this.#pending.get(data.id)
      if (!resolve) return
      this.#pending.delete(data.id)
      resolve(data)
    }
    worker.onerror = () => {
      this.close()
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
