import type { Conversation } from '@sand/engine/contract'
import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { event, service, type Dispose } from 'drydock'

export const entryKinds = ['rule', 'decision', 'pointer', 'observation'] as const

export type EntryKind = (typeof entryKinds)[number]

export const entryStatuses = ['active', 'candidate', 'stale', 'retired'] as const

export type EntryStatus = (typeof entryStatuses)[number]

export const entrySources = ['user', 'agent', 'import'] as const

export type EntrySource = (typeof entrySources)[number]

export interface Trigger {
  path: string
  hash: string
}

export interface Entry {
  id: string
  kind: EntryKind
  topic: string
  text: string
  source: EntrySource
  created: number
  updated: number
  verifiedAt: number
  ttlDays: number | null
  supersedes: string | null
  conflicts: string | null
  status: EntryStatus
  trigger: Trigger | null
  tasks: string[]
}

export interface MemoryRef {
  space: string
  id: string
}

export interface MemoryDoc {
  text: string
  etag: string
}

export interface Health {
  active: number
  candidate: number
  stale: number
  conflicts: number
  consolidate: boolean
}

export interface RefHealth {
  ref: MemoryRef
  health: Health | null
}

export interface MemoryEntries {
  entries: Entry[]
  health: Health
  etag: string
}

export interface EntryPut {
  id?: string
  kind: EntryKind
  topic: string
  text: string
}

export interface MemoryPutResult extends MemoryEntries {
  entry: Entry
}

export const entryActions = ['keep', 'drop', 'recheck', 'undo'] as const

export type EntryAction = (typeof entryActions)[number]

export type Origin = EntrySource | 'sync' | 'tidy'

export interface MemoryChange {
  entries: Entry[]
  origin: Origin
  etag: string
}

export interface Version {
  at: number
  hash: string
}

export type Versions = Record<string, Record<string, Version>>

export interface Tidied {
  refs: number
  faded: number
  staled: number
  flagged: number
  purged: number
  consolidate: MemoryRef[]
}

export interface MemorySpace {
  name: string
  title: string
  about: string
  of(conversation: Conversation): string | undefined
  legacy(id: string): string
  root?(id: string): string | undefined
}

export interface Layer {
  ref: MemoryRef
  title: string
}

export type Layers = (ref: MemoryRef) => Layer[]

export type Keepers = (ref: MemoryRef) => MemoryRef[]

export interface Memory {
  space(space: MemorySpace): Dispose
  layer(layers: Layers): Dispose
  keepers(keepers: Keepers): Dispose
  of(conversation: Conversation): MemoryRef | undefined
  read(ref: MemoryRef): Promise<MemoryDoc>
  write(ref: MemoryRef, doc: MemoryDoc): Promise<MemoryDoc>
  list(ref: MemoryRef): Promise<MemoryEntries>
  health(refs: MemoryRef[]): Promise<RefHealth[]>
  act(ref: MemoryRef, entry: string, action: EntryAction): Promise<MemoryEntries>
  put(ref: MemoryRef, entry: EntryPut): Promise<MemoryPutResult>
  tidy(): Promise<Tidied | undefined>
  forget(ref: MemoryRef): void
  versions(space: string): Promise<Versions>
  entries(ref: MemoryRef, ids: string[]): Promise<Entry[]>
  merge(ref: MemoryRef, entries: Entry[]): Promise<void>
}

export const markdownLimit = 25_000

const MOST_HEALTH_REFS = 200

export const newer = (version: Version | undefined, than: Version | undefined) =>
  version !== undefined && (than === undefined || version.at > than.at || (version.at === than.at && version.hash > than.hash))

export const memory = service<Memory>('memory')

export const memoryChange = event<(ref: MemoryRef, change: MemoryChange) => void>('memory.change')

export const entryId = schema(z => z.string().regex(/^[0-9a-z]{8}$/))

export const entrySchema = schema(z =>
  z.object({
    id: entryId(z),
    kind: z.enum(entryKinds),
    topic: z.string().min(1).max(40),
    text: z.string().min(1).max(markdownLimit),
    source: z.enum(entrySources),
    created: z.number(),
    updated: z.number(),
    verifiedAt: z.number(),
    ttlDays: z.number().int().positive().nullable(),
    supersedes: entryId(z).nullable(),
    conflicts: entryId(z).nullable(),
    status: z.enum(entryStatuses),
    trigger: z.object({ path: z.string(), hash: z.string() }).nullable(),
    tasks: z.array(z.string()),
  }),
)

const ref = schema(z => z.object({ space: z.string(), id: z.string() }))

export const memoryChangeWire = wireEvent<[ref: MemoryRef, doc: MemoryDoc]>('memory.change')

export const memoryRead = request('memory.read', { input: ref, output: type<MemoryDoc>() })
export const memoryWrite = request('memory.write', {
  input: z => ref(z).extend({ text: z.string().max(markdownLimit), etag: z.string() }),
  output: type<MemoryDoc>(),
})
export const memoryList = request('memory.list', { input: ref, output: type<MemoryEntries>() })
export const memoryHealth = request('memory.health', { input: z => z.object({ refs: z.array(ref(z)).max(MOST_HEALTH_REFS) }), output: type<RefHealth[]>() })
export const memoryAct = request('memory.act', {
  input: z => ref(z).extend({ entry: entryId(z), action: z.enum(entryActions) }),
  output: type<MemoryEntries>(),
})
export const memoryPut = request('memory.put', {
  input: z =>
    z.object({
      ref: ref(z),
      id: entryId(z).optional(),
      kind: z.enum(entryKinds),
      topic: z.string().trim().min(1).max(40),
      text: z.string().trim().min(1).max(markdownLimit),
    }),
  output: type<MemoryPutResult>(),
})
