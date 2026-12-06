import type { Hello, HelloField, HelloTags, HelloValues, hello, InputOf } from '@sand/host-hub/contract'
import { isRecord } from '@sand/util'
import { readStored, writeStored } from '@sand/devices-identity/browser'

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
  const kept = readStored(key)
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
      if (changed) writeStored(key, { tag, tags, shared: cachedShared })
      const retagged = taken !== undefined && taken !== reply.tag
      taken = reply.tag
      values = { ...cachedShared, ...reply.fresh }
      return retagged
    },
    read: <T>(field: HelloField<T>) => values?.[field.id] as T | undefined,
  }
}

export type HelloMemory = ReturnType<typeof helloMemory>
