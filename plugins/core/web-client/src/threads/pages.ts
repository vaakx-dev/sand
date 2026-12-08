import type { Entry } from '@sand/chats/contract'
import { sessionEntries, sessionEntriesRead, sessionPage } from '@sand/server/contract'
import type { Wire } from '@sand/devices-contract'
import { hasOlder, loadedPath, merge } from './path'
import type { Store } from './store'

export const threadPages = (wire: Wire, store: Store) => {
  const pending = new Map<string, Promise<void>>()
  const readingEntries = new Map<string, Promise<void>>()

  const once = (key: string, run: () => Promise<void>) => {
    const existing = pending.get(key)
    if (existing) return existing
    const request = run()
      .catch(() => {})
      .finally(() => pending.delete(key))
    pending.set(key, request)
    return request
  }

  const page = (id: string) =>
    once(`page:${id}`, async () => {
      const thread = store.threads.get(id)
      const path = thread ? loadedPath(thread) : []
      const oldest = path[0]
      if (!thread || !oldest || !hasOlder(thread, path)) return
      const result = await wire.call(sessionPage, { session: id, before: oldest.id }, thread.device)
      merge(thread, result.entries)
      if (!result.entries.length || (oldest.parent && !thread.entries.has(oldest.parent))) thread.floor = oldest.id
      store.changed(id)
    })

  const full = (id: string) =>
    once(`full:${id}`, async () => {
      const thread = store.threads.get(id)
      if (!thread || thread.complete) return
      merge(thread, await wire.call(sessionEntries, { session: id }))
      thread.complete = true
      store.changed(id)
    })

  const loadEntries = async (id: string, entries: string[]) => {
    const thread = store.threads.get(id)
    if (!thread || !entries.length) return
    const inFlight = new Set<Promise<void>>()
    const needed: string[] = []
    for (const entryId of new Set(entries)) {
      const existing = thread.entries.get(entryId)
      if (existing && !existing.slim) continue
      const active = readingEntries.get(`${id}:${entryId}`)
      if (active) inFlight.add(active)
      else needed.push(entryId)
    }
    if (needed.length) {
      const batch = wire
        .call(sessionEntriesRead, { session: id, entries: needed }, thread.device)
        .then(loaded => {
          const current = store.threads.get(id)
          if (!current || !loaded.length) return
          merge(current, loaded)
          store.changed(id, true)
        })
        .catch(() => {})
        .finally(() => {
          for (const entryId of needed) readingEntries.delete(`${id}:${entryId}`)
        })
      for (const entryId of needed) readingEntries.set(`${id}:${entryId}`, batch)
      inFlight.add(batch)
    }
    if (inFlight.size) await Promise.all(inFlight)
  }

  const findLast = async (id: string, test: (entry: Entry) => boolean) => {
    for (let size = -1; ; ) {
      const thread = store.threads.get(id)
      const path = thread ? loadedPath(thread) : []
      const found = path.findLast(test)
      if (found || !thread || path.length === size || !hasOlder(thread, path)) return found
      size = path.length
      await page(id)
    }
  }

  return { page, full, loadEntries, findLast }
}
