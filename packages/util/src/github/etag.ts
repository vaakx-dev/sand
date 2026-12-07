interface EtagEntry<T> {
  etag: string
  value: T
}

interface EtagStore<T> {
  get(key: string): EtagEntry<T> | undefined
  set(key: string, etag: string, value: T): void
  delete(key: string): void
  clear(): void
}

const DEFAULT_MAX_ENTRIES = 300

function createEtagStore<T = unknown>(maxEntries = DEFAULT_MAX_ENTRIES): EtagStore<T> {
  const entries = new Map<string, EtagEntry<T>>()

  return {
    get(key: string): EtagEntry<T> | undefined {
      const found = entries.get(key)
      if (!found) return undefined
      entries.delete(key)
      entries.set(key, found)
      return found
    },
    set(key: string, etag: string, value: T): void {
      entries.delete(key)
      entries.set(key, { etag, value })
      if (entries.size <= maxEntries) return
      const oldest = entries.keys().next().value
      if (oldest !== undefined) entries.delete(oldest)
    },
    delete(key: string): void {
      entries.delete(key)
    },
    clear(): void {
      entries.clear()
    },
  }
}

export { createEtagStore, type EtagEntry, type EtagStore }
