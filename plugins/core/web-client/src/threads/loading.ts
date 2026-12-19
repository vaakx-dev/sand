import { contextGet } from '@sand/compaction/contract'
import { type OpenedSession, sessionOpen, sessionSince } from '@sand/server/contract'
import type { Wire } from '@sand/devices-contract'
import { errorMessage } from '@sand/util'
import type { Context } from 'drydock'
import { modelsChange, type Thread, threadChange } from '../contract'
import { after, wait } from '../detached'
import { catchUp } from './live'
import { merge, turnStart } from './path'
import type { Store } from './store'

const retryDelay = 600
const LOAD_TIMEOUT_MS = 15_000
const CACHE_HEAD_START_MS = 16

export const threadLoader = (ctx: Context, wire: Wire, store: Store, hydrate: (id: string) => Promise<void> | undefined) => {
  const loading = new Map<string, { epoch: number; promise: Promise<Thread | undefined> }>()
  const epochs = new Map<string, number>()
  const missing = new Map<string, string>()

  const epochOf = (device: string) => epochs.get(device) ?? 0
  const fresh = (device: string, epoch: number) => epochOf(device) === epoch

  const apply = (thread: Thread, opened: OpenedSession) => {
    merge(thread, opened.entries)
    thread.cached = false
    thread.info = { ...thread.info, head: opened.info.head }
    thread.cursor = opened.info.head ?? undefined
    thread.loaded = true
    thread.failed = undefined
    missing.delete(thread.id)
    if (opened.live || !thread.turn) catchUp(thread, { live: opened.live ?? [], tools: opened.tools ?? {}, mark: opened.mark })
    if (thread.turn) thread.started ??= turnStart(thread)
    if (opened.pending) store.pending(thread.id, opened.pending)
    const nextSettings = opened.settings
    const settingsChanged = nextSettings !== undefined && JSON.stringify(store.settings.get(thread.id)) !== JSON.stringify(nextSettings)
    if (settingsChanged) store.settings.set(thread.id, nextSettings)
    void wire.call(contextGet, { session: thread.id }, thread.device).then(usage => store.context(thread.id, usage), () => {})
    store.changed(thread.id)
    if (settingsChanged) ctx.emit(modelsChange)
    return thread
  }

  const install = (opened: OpenedSession, device = store.deviceOf(opened.info.id)) => {
    const thread = store.upsert(opened.info, device)
    thread.complete = !opened.partial
    thread.carried = opened.carried ?? []
    thread.floor = undefined
    return apply(thread, opened)
  }

  const reconnecting = (id: string) => !wire.ready(store.deviceOf(id))

  const failure = (id: string) => store.threads.get(id)?.failed ?? missing.get(id)

  const problem = (id: string, message?: string) => {
    const thread = store.threads.get(id)
    missing.delete(id)
    if (thread) {
      thread.failed = message
      store.changed(id)
      return
    }
    if (message) missing.set(id, message)
    ctx.emit(threadChange, id)
  }

  const open = async (id: string, device: string, active: () => boolean) => {
    const request = () => wire.call(sessionOpen, { session: id }, device)
    const opened = await request().catch(error => (reconnecting(id) || !active() ? Promise.reject(error) : wait(retryDelay).then(() => active() ? request() : undefined)))
    return opened && active() ? install(opened, device) : undefined
  }

  const resume = (thread: Thread, cursor: string, active: () => boolean) => {
    const after = thread.entries.get(cursor)?.seq ?? cursor
    return wire.call(sessionSince, { session: thread.id, after }, thread.device).then(
      delta => {
        if (!active()) return undefined
        return delta ? apply(store.upsert(delta.info, thread.device), delta) : open(thread.id, thread.device, active)
      },
      () => (active() ? open(thread.id, thread.device, active) : undefined),
    )
  }

  const request = (id: string, device: string, active: () => boolean) => {
    const thread = store.threads.get(id)
    return thread?.cursor && thread.entries.size ? resume(thread, thread.cursor, active) : open(id, device, active)
  }

  const load = (id: string) => {
    const device = store.deviceOf(id)
    const epoch = epochOf(device)
    const existing = loading.get(id)
    if (existing && existing.epoch === epoch) return existing.promise
    const active = () => fresh(device, epoch) && loading.get(id)?.promise === pending
    const timed = Promise.withResolvers<Thread | undefined>()
    const cancel = after(LOAD_TIMEOUT_MS, () => timed.reject(new Error('The connection timed out.')))
    const pending: Promise<Thread | undefined> = timed.promise.catch(error => {
      if (active()) problem(id, errorMessage(error) || 'The connection was interrupted.')
      return undefined
    }).finally(() => {
      cancel()
      if (loading.get(id)?.promise === pending) loading.delete(id)
    })
    loading.set(id, { epoch, promise: pending })
    if (failure(id)) problem(id)
    const fetch = async () => {
      const cached = hydrate(id)
      if (cached) await Promise.race([cached.catch(() => {}), wait(CACHE_HEAD_START_MS)])
      if (active()) return request(id, device, active)
    }
    void fetch().then(timed.resolve, timed.reject)
    return pending
  }

  const reconnect = (device: string) => {
    epochs.set(device, epochOf(device) + 1)
  }

  ctx.on(threadChange, id => {
    const thread = store.open(id) ? store.threads.get(id) : undefined
    const head = thread?.info.head
    if (thread?.loaded && !thread.failed && head && !thread.entries.has(head)) void load(id)
  })

  return { install, load, reconnect, failure }
}
