import type { Store } from '../threads/store'
import type { CachedScope } from './reads'
import type { CachedThread } from './records'
import { Written, writeBatch } from './written'

const maxFailures = 2

export const createWriter = (store: Store) => {
  let scope: string | undefined
  let written = new Written()
  let touched = false
  let failures = 0
  const dirty = new Set<string>()
  const removed = new Set<string>()
  const opened = new Map<string, number>()

  const working = () => failures < maxFailures
  const flush = async () => {
    if (!scope || !working()) return false
    const ids = [...dirty]
    const gone = [...removed]
    const saveMeta = touched
    const target = written
    const batch = writeBatch(scope, target, opened, store.current)
    dirty.clear()
    removed.clear()
    touched = false
    try {
      for (const id of ids) {
        const thread = store.threads.get(id)
        if (thread) batch.write(thread)
      }
      for (const id of gone) batch.remove(id)
      await batch.flush(store, saveMeta)
      if (written === target) failures = 0
      return true
    } catch {
      if (written !== target) return false
      failures++
      for (const id of ids) if (!removed.has(id)) dirty.add(id)
      for (const id of gone) if (!dirty.has(id)) removed.add(id)
      touched ||= saveMeta
      return false
    }
  }

  return {
    flush,
    scope: () => scope,
    has: (id: string) => !scope || written.bytes.has(id),
    busy: () => working() && (dirty.size > 0 || removed.size > 0 || touched),
    usable: working,
    opened: (id: string) => opened.get(id),
    changed(id: string) {
      if (!scope) return
      removed.delete(id)
      dirty.add(id)
    },
    removed(id: string) {
      dirty.delete(id)
      opened.delete(id)
      if (scope) removed.add(id)
    },
    touch(id: string) {
      opened.set(id, Date.now())
      touched = true
      failures = 0
    },
    forget() {
      scope = undefined
      written = new Written()
      removed.clear()
      dirty.clear()
      opened.clear()
      touched = false
      failures = 0
    },
    hydrated(id: string, cached: CachedThread) {
      written.tails.set(id, cached)
    },
    adopt(next: string, { meta, summaries }: CachedScope) {
      scope = next
      written.adopt(meta, summaries)
      for (const [id, at] of Object.entries(meta.opened)) if (!opened.has(id)) opened.set(id, at)
      for (const id of store.threads.keys()) dirty.add(id)
    },
  }
}

export type Writer = ReturnType<typeof createWriter>
