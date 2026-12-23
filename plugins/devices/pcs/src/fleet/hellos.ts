import type { Hello, HelloField, HelloTags, HelloValues, hello, InputOf } from '@sand/host-hub/contract'
import { isRecord } from '@sand/util'
import { readStored, writeStored } from '@sand/util/storage'

const MAX_STORED_CHARS = 128 * 1024

function fitsStorage(value: unknown) {
  let remaining = MAX_STORED_CHARS
  function visit(item: unknown): boolean {
    if (typeof item === 'string') remaining -= item.length + 3
    else if (Array.isArray(item)) {
      remaining -= 3
      if (item.length > remaining) return false
      for (const entry of item) if (!visit(entry)) return false
    } else if (isRecord(item)) {
      remaining -= 3
      for (const key in item) {
        remaining -= key.length + 3
        if (remaining < 0 || !visit(item[key])) return false
      }
    } else remaining -= 12
    return remaining >= 0
  }
  return visit(value)
}

interface Kept {
  tag: string
  tags: HelloTags
  shared: HelloValues
}

const isTags = (value: unknown): value is HelloTags =>
  isRecord(value) && Object.values(value).every(entry => typeof entry === 'string')

const isKept = (value: unknown): value is Kept =>
  isRecord(value) && typeof value.tag === 'string' && isTags(value.tags) && isRecord(value.shared)

const mergeShared = (cached: HelloValues, reply: Hello): HelloValues => {
  if (!reply.tags) return reply.shared ?? cached
  const next: HelloValues = {}
  for (const id of Object.keys(reply.tags)) {
    if (id in cached) next[id] = cached[id]
  }
  if (reply.shared) Object.assign(next, reply.shared)
  return next
}

export const helloMemory = (pc: string) => {
  const key = `sand-hello-${pc}`
  const kept = readStored(key, MAX_STORED_CHARS)
  let tag: string | undefined
  let tags: HelloTags = {}
  let cachedShared: HelloValues = {}
  let taken: string | undefined
  let values: HelloValues | undefined

  if (isKept(kept)) {
    tag = kept.tag
    tags = { ...kept.tags }
    cachedShared = { ...kept.shared }
  }

  return {
    greeting: (since: string | undefined): InputOf<typeof hello> => ({
      since: since ?? null,
      ...(tag && { known: tag, tags: { ...tags } }),
    }),
    take(reply: Hello) {
      const nextShared = mergeShared(cachedShared, reply)
      const nextTags = reply.tags ? { ...reply.tags } : {}
      const changed = tag !== reply.tag || reply.shared !== undefined
      tag = reply.tag
      tags = nextTags
      cachedShared = nextShared
      if (changed) {
        const snapshot = { tag, tags, shared: cachedShared }
        if (fitsStorage(snapshot)) writeStored(key, snapshot, MAX_STORED_CHARS)
      }
      const retagged = taken !== undefined && taken !== reply.tag
      taken = reply.tag
      values = { ...cachedShared, ...reply.fresh }
      return retagged
    },
    read: <T>(field: HelloField<T>) => values?.[field.id] as T | undefined,
  }
}

export type HelloMemory = ReturnType<typeof helloMemory>
