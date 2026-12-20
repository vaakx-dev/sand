import { type Pcs, pcsChange, type Wire } from '@sand/devices-contract'
import { helloDelta, helloRemoved } from '@sand/server/contract'
import { onIdle } from '@sand/reactive'
import type { Context } from 'drydock'
import { addressedThread, type Thread, threadSelect } from '../contract'
import { after } from '../detached'
import { onPcHello } from '../greeted'
import type { Store } from '../threads/store'
import { autosave } from './autosave'
import { createDevice } from './device'
import { readScope, readThread } from './reads'
import type { Meta } from './records'
import { fillThread, restoreScope } from './restore'
import { wipeScope } from './scope'
import { createWriter } from './writer'

const restoreWait = 1500

const preloaded = 5

const recentlyOpened = (meta: Meta) =>
  Object.entries(meta.opened)
    .sort(([, a], [, b]) => b - a)
    .map(([id]) => id)

const unpaired = (pcs: Pcs) => {
  const { phase } = pcs.pairing()
  return phase === 'unpaired' || phase === 'removed'
}

export const createCache = (ctx: Context, store: Store, wire: Wire, pcs: Pcs) => {
  const writer = createWriter(store)
  const schedule = autosave(ctx, store, writer)
  const scope = store.here()
  const device = createDevice(ctx, scope, writer.scope)
  let forgotten = false
  let generation = 0
  const authoritative = new Set<string>()
  const deleted = new Set<string>()
  const reading = new Map<string, Promise<void>>()

  const unread = (thread?: Thread): thread is Thread => Boolean(thread && !thread.loaded && !thread.cursor)

  const read = (id: string) => {
    const thread = store.threads.get(id)
    if (forgotten || !unread(thread) || !writer.has(id)) return
    const existing = reading.get(id)
    if (existing) return existing
    const pending = readThread(scope, id).then(found => {
      if (!found || store.threads.get(id) !== thread || !unread(thread)) return
      if (!found.legacy) writer.hydrated(id, found.cached)
      fillThread(thread, found.cached)
      store.changed(id)
    }, () => {}).finally(() => {
      if (reading.get(id) === pending) reading.delete(id)
    })
    reading.set(id, pending)
    return pending
  }

  const restore = async () => {
    const started = generation
    const cached = await readScope(scope)
    if (started !== generation) return
    const summaries = cached.summaries.filter(({ device, info }) => !authoritative.has(device) && !deleted.has(info.id))
    const synced = Object.fromEntries(Object.entries(cached.meta.synced).filter(([device]) => !authoritative.has(device)))
    restoreScope(store, { ...cached, summaries, meta: { ...cached.meta, synced } })
    writer.adopt(scope, cached)
    for (const { info } of cached.summaries) if (!store.threads.has(info.id)) writer.removed(info.id)
    device.resume()
    schedule()
    const asked = addressedThread()
    if (asked) await read(asked)
    onIdle(() => {
      if (generation !== started) return
      for (const id of recentlyOpened(cached.meta).slice(0, preloaded)) void read(id)
    })
  }

  let restoring: Promise<void> | undefined
  const resume = () => {
    if (restoring) return restoring
    const pending = restore().catch(() => {}).finally(() => {
      if (restoring === pending) restoring = undefined
    })
    restoring = pending
    return pending
  }

  const retryRestore = async () => {
    const started = generation
    await restoring
    if (started === generation && !writer.scope()) await resume()
  }

  const ready = Promise.race([resume(), new Promise<void>(resolve => after(restoreWait, resolve))])

  const forget = () => {
    generation++
    restoring = undefined
    authoritative.clear()
    deleted.clear()
    reading.clear()
    writer.forget()
    device.forget()
    for (const id of [...store.threads.keys()]) store.remove(id)
    store.synced.clear()
    void wipeScope(scope).catch(() => {})
  }

  const hydrate = (id: string) => {
    writer.touch(id)
    schedule()
    return read(id)
  }

  ctx.on(threadSelect, id => {
    if (id) writer.touch(id)
  })

  onPcHello(ctx, wire, pcs, pc => {
    if (forgotten && pc !== scope) return
    forgotten = false
    if (!writer.scope()) {
      if (!wire.hello(helloDelta, pc)) authoritative.add(pc)
      for (const id of wire.hello(helloRemoved, pc) ?? []) deleted.add(id)
      void retryRestore()
    }
    schedule()
  })

  ctx.on(pcsChange, () => {
    if (!unpaired(pcs) || forgotten) return
    forgotten = true
    forget()
  })

  return {
    ready,
    hydrate,
    device: device.cache,
  }
}

export type Cache = ReturnType<typeof createCache>
