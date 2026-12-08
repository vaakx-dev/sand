import type { UserContent } from '@sand/chats/contract'
import { wireHello } from '@sand/devices-contract'
import { mediaView } from '@sand/media/web/contract'
import { Refused as ChunkRefused, uploadBlob, type Resumable } from '@sand/transfers/contract'
import { errorMessage, uuid } from '@sand/util'
import { listen, onTimeout, sig, type Sig } from '@vaakx-dev/vrui'
import { attachmentsUpload } from '../contract'
import type { ShelfContext } from './context'
import type { Held, Upload } from './contract'
import { forgetUpload, keepUpload, resumeUpload } from './resume'

interface Place {
  file: File
  device: string | undefined
  state: Sig<Upload>
  resumable: Resumable
}

interface Running extends Place {
  signal: AbortSignal
}

interface Job extends Running {
  cancel(): void
  result: Promise<UserContent>
}

class Refusal extends Error {}

const FILES_AT_ONCE = 3

const CHUNK_TIMEOUT_MS = 120_000

const FIRST_RETRY_DELAY_MS = 1_000

const MAX_RETRY_DELAY_MS = 5_000

const delay = (ms: number) => new Promise<void>(resolve => onTimeout(resolve, ms))

const restart = (resumable: Resumable) => {
  resumable.transfer = uuid()
  resumable.arrived.clear()
}

const keyOf = (device: string | undefined) => device ?? ''

const final = (error: unknown) => error instanceof Refusal || error instanceof ChunkRefused

export const createUploads = (ctx: ShelfContext) => {
  const jobs = new WeakMap<File, Map<string, Job>>()
  const version = sig(0)
  const waiting: (() => void)[] = []
  const reconnected = new Set<() => void>()
  let active = 0

  const wake = () => {
    for (const resume of [...reconnected]) resume()
  }
  ctx.on(wireHello, wake)
  listen(window, 'online', wake)

  const reachable = (device: string | undefined) => navigator.onLine && ctx.wire.ready(device)

  const reconnect = (job: Running) =>
    new Promise<void>(resolve => {
      const resume = () => {
        if (!reachable(job.device) && !job.signal.aborted) return
        reconnected.delete(resume)
        stop()
        resolve()
      }
      reconnected.add(resume)
      const stop = listen(job.signal, 'abort', resume)
      resume()
    })

  const slot = () =>
    new Promise<void>(resolve => {
      const take = () => {
        active++
        resolve()
      }
      if (active < FILES_AT_ONCE) take()
      else waiting.push(take)
    })

  const freeSlot = () => {
    active--
    waiting.shift()?.()
  }

  const transfer = async (job: Running) => {
    const fetchFrom = (path: string, init?: RequestInit) => ctx.wire.fetch(path, init, job.device, { timeout: CHUNK_TIMEOUT_MS })
    const progress = (sent: number) => {
      job.state.set({ phase: 'uploading', sent })
      keepUpload(job.file, job.device, job.resumable)
    }
    const sent = await uploadBlob(fetchFrom, job.file, { progress, signal: job.signal, resumable: job.resumable })
    const uploaded = await ctx.wire.call(attachmentsUpload, { ...sent, name: job.file.name }, job.device).finally(() => {
      restart(job.resumable)
      forgetUpload(job.file, job.device)
    })
    if ('refused' in uploaded) throw new Refusal(uploaded.refused)
    return uploaded.added
  }

  const attempt = async (job: Running, retryDelayMs: number): Promise<UserContent> => {
    try {
      return await transfer(job)
    } catch (error) {
      if (job.signal.aborted || final(error)) throw error
      if (!reachable(job.device)) {
        job.state.set({ phase: 'offline', sent: job.state.get().sent })
        await reconnect(job)
        return attempt(job, FIRST_RETRY_DELAY_MS)
      }
      job.state.set({ phase: 'retrying', sent: job.state.get().sent })
      await delay(retryDelayMs)
      return attempt(job, Math.min(retryDelayMs * 2, MAX_RETRY_DELAY_MS))
    }
  }

  const remember = (file: File, content: UserContent) => {
    if (content.type === 'image') ctx.get(mediaView)?.remember(content.hash, file)
    if (content.type === 'file' && content.mediaId) ctx.get(mediaView)?.remember(content.mediaId, file)
  }

  const failed = (job: Running, error: unknown) => (job.signal.aborted ? 'Removed' : errorMessage(error))

  const run = async (job: Running) => {
    job.state.set({ phase: 'queued', sent: job.state.get().sent })
    if (!job.resumable.arrived.size) await resumeUpload(job.file, job.device, job.resumable)
    await slot()
    try {
      const content = await attempt(job, FIRST_RETRY_DELAY_MS)
      remember(job.file, content)
      job.state.set({ phase: 'done', sent: job.file.size, content })
      return content
    } catch (error) {
      job.state.set({ phase: 'failed', sent: job.state.get().sent, error: failed(job, error) })
      throw error
    } finally {
      freeSlot()
    }
  }

  const launch = (place: Place) => {
    const controller = new AbortController()
    const running = { ...place, signal: controller.signal }
    const job: Job = { ...running, cancel: () => controller.abort(), result: run(running) }
    job.result.catch(() => {})
    const forFile = jobs.get(place.file) ?? new Map<string, Job>()
    forFile.set(keyOf(place.device), job)
    jobs.set(place.file, forFile)
    version.update(count => count + 1)
    return job
  }

  const jobOf = (file: File, device: string | undefined) => jobs.get(file)?.get(keyOf(device))

  const create = (file: File, device: string | undefined) =>
    launch({ file, device, state: sig<Upload>({ phase: 'queued', sent: 0 }), resumable: { transfer: uuid(), arrived: new Set() } })

  const start = (file: File, device: string | undefined) => jobOf(file, device) ?? create(file, device)

  const retried = (job: Job) => (job.state.get().phase === 'failed' ? launch(job) : job)

  const content = async (item: Held, device: string | undefined) => {
    if (!(item instanceof File)) return item
    try {
      return await retried(start(item, device)).result
    } catch (error) {
      throw new Error(`${item.name} didn't upload`, { cause: error })
    }
  }

  return {
    start: (file: File, device: string | undefined) => void start(file, device),
    state(file: File, device: string | undefined) {
      version.get()
      return jobOf(file, device)?.state.get()
    },
    retry(file: File, device: string | undefined) {
      const job = jobOf(file, device)
      if (job) retried(job)
    },
    cancel(file: File) {
      for (const job of jobs.get(file)?.values() ?? []) {
        job.cancel()
        forgetUpload(file, job.device)
      }
      jobs.delete(file)
      version.update(count => count + 1)
    },
    content: (items: Held[], device: string | undefined) => Promise.all(items.map(item => content(item, device))),
  }
}

export type Uploads = ReturnType<typeof createUploads>
