import { hasMemory, type AgentRole, type MemoryAgentRole } from '@sand/agents/contract'
import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { event, service } from 'drydock'
import type { z } from 'zod'

type EntryKind = (typeof entryKinds)[number]
type EntryStatus = (typeof entryStatuses)[number]
type EntrySource = (typeof entrySources)[number]
type Origin = EntrySource | 'sync' | 'tidy'

interface Trigger {
  path: string
  hash: string
}

interface Entry {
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

interface Health {
  active: number
  candidate: number
  stale: number
  conflicts: number
  consolidate: boolean
}

interface MemoryEntries {
  agentId: string
  entries: Entry[]
  health: Health
  etag: string
}

interface MemorySaveResult extends MemoryEntries {
  entry: Entry
}

interface MemoryChange {
  agentId: string
  entries: Entry[]
  health: Health
  origin: Origin
  etag: string
}

interface Version {
  at: number
  hash: string
}

type MemorySaveInput = z.output<ReturnType<typeof memorySaveInput>>

interface Memory {
  list(agentId: string): Promise<MemoryEntries>
  save(input: MemorySaveInput): Promise<MemorySaveResult>
  drop(agentId: string, id: string): Promise<MemoryEntries>
  keep(agentId: string, id: string): Promise<MemoryEntries>
  forget(agentId: string): void
}

const entryKinds = ['rule', 'decision', 'pointer', 'observation'] as const
const entryStatuses = ['active', 'candidate', 'stale', 'retired'] as const
const entrySources = ['user', 'agent', 'import'] as const
const markdownLimit = 25_000

const agentIdSchema = schema(z => z.string().min(1))
const entryId = schema(z => z.string().regex(/^[0-9a-z]{8}$/))

const entrySchema = schema(z =>
  z.object({
    id: entryId(z),
    kind: z.enum(entryKinds),
    topic: z.string().trim().min(1).max(40),
    text: z.string().trim().min(1).max(markdownLimit),
    source: z.enum(entrySources),
    created: z.number().int().nonnegative(),
    updated: z.number().int().nonnegative(),
    verifiedAt: z.number().int().nonnegative(),
    ttlDays: z.number().int().positive().nullable(),
    supersedes: entryId(z).nullable(),
    conflicts: entryId(z).nullable(),
    status: z.enum(entryStatuses),
    trigger: z.object({ path: z.string(), hash: z.string() }).nullable(),
    tasks: z.array(z.string()),
  }),
)

const memorySaveInput = schema(z =>
  z.object({
    agentId: agentIdSchema(z),
    id: entryId(z).optional(),
    kind: z.enum(entryKinds),
    topic: z.string().trim().min(1).max(40),
    text: z.string().trim().min(1).max(markdownLimit),
  }),
)

const memoryEntryTarget = schema(z =>
  z.object({
    agentId: agentIdSchema(z),
    entryId: entryId(z),
  }),
)

const callers = 'any'

const memoryList = request('memory.list', {
  input: z => z.object({ agentId: agentIdSchema(z) }),
  output: type<MemoryEntries>(),
  callers,
})

const memorySave = request('memory.save', {
  input: memorySaveInput,
  output: type<MemorySaveResult>(),
  callers,
})

const memoryDrop = request('memory.drop', {
  input: memoryEntryTarget,
  output: type<MemoryEntries>(),
  callers,
})

const memoryKeep = request('memory.keep', {
  input: memoryEntryTarget,
  output: type<MemoryEntries>(),
  callers,
})

const memoryChangeWire = wireEvent<MemoryChange>('memory.change')
const memoryChange = event<(change: MemoryChange) => void>('memory.change')
const memory = service<Memory>('memory')

function newer(version: Version | undefined, than: Version | undefined): boolean {
  return version !== undefined && (than === undefined || version.at > than.at || (version.at === than.at && version.hash > than.hash))
}

function assertMemoryRole(role: AgentRole): asserts role is MemoryAgentRole {
  if (!hasMemory(role)) throw new Error(`Agent role "${role}" does not have private memory`)
}

export {
  assertMemoryRole,
  entryId,
  entryKinds,
  entrySchema,
  entrySources,
  entryStatuses,
  hasMemory,
  markdownLimit,
  memory,
  memoryChange,
  memoryChangeWire,
  memoryDrop,
  memoryKeep,
  memoryList,
  memorySave,
  memorySaveInput,
  newer,
  type Entry,
  type EntryKind,
  type EntrySource,
  type EntryStatus,
  type Health,
  type Memory,
  type MemoryAgentRole,
  type MemoryChange,
  type MemoryEntries,
  type MemorySaveInput,
  type MemorySaveResult,
  type Origin,
  type Trigger,
  type Version,
}
