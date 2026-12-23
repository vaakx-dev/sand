import type { AppendMeta, Entry } from './entry'
import type { Message } from './message'

export type ChatKind = 'thread' | 'agent' | 'quick'

export interface SessionInfo {
  id: string
  created: number
  cwd: string
  project: string | null
  head: string | null
  kind: ChatKind
  parent: string | null
  origin: string | null
  title: string
  talked: number
  seen: boolean
  pinned: boolean
  archived: number | null
  snoozed: number | null
  position: number | null
}

export type ChatPatch = Partial<Pick<SessionInfo, 'kind' | 'parent' | 'title' | 'talked' | 'seen' | 'pinned' | 'archived' | 'snoozed' | 'position'>>

export interface NewAgent {
  id?: string
  parent?: string
  cwd: string
  project?: string | null
  title: string
  origin?: string
}

export interface NewThread {
  id?: string
  project?: string | null
}

export interface Relocation {
  cwd: string
  project: string | null
  note: string
}

export interface SessionSummary extends SessionInfo {
  updated: number
  messages: number
}

export interface PageSize {
  entries?: number
  bytes?: number
}

export interface EntryPage {
  entries: Entry[]
  more: boolean
}

export interface Branch {
  entry: string
  leaf: string
}

export interface SyncedSummaries {
  sessions: SessionSummary[]
  removed: string[]
  sync: string
  delta: boolean
}

export interface UsageWatermark {
  count: number
  maxRowid: number
  rev: number
  chatSeq: number
  epoch: string
}

export interface UsageRow {
  rowid: number
  session: string
  at: number
  turn: string | null
  data: string
}

export interface Session extends SessionInfo {
  prepareAppend(type: string, data: unknown): (meta?: AppendMeta) => Entry
  append(type: string, data: unknown, meta?: AppendMeta): Entry
  entry(id: string): Entry | undefined
  entriesById(ids: string[]): Entry[]
  path(turn?: string, through?: string): Entry[]
  pathSince(stopAt: string | null, stopTypes?: string[]): Entry[]
  page(before?: string | null, size?: PageSize): EntryPage
  since(after: number | string): Entry[] | undefined
  carried(before: string, types: string[]): Entry[]
  first(type: string): Entry | undefined
  latest(type: string): Entry | undefined
  forks(): Branch[][]
  entries(): Entry[]
  messages(): Message[]
  checkout(entry: string | null): void
}

export interface Sessions {
  thread(cwd: string, options?: NewThread): Session
  quick(): Session
  agent(spec: NewAgent): Session
  children(parent: string): SessionSummary[]
  update(id: string, patch: ChatPatch): Session
  relocate(id: string, relocation: Relocation): Promise<Session>
  rename(id: string, title: string): void
  pin(id: string, pinned: boolean): Session
  archive(id: string, archived: boolean): Promise<Session>
  snooze(id: string, until: number | null): Session
  remove(id: string): Promise<void>
  open(id: string): Session | undefined
  require(id: string): Session
  list(): SessionSummary[]
  synced(since: string | null, active: string[]): SyncedSummaries
  usageSince(since: number): Entry[]
  usageWatermark(): UsageWatermark
  usagePage?(at: number, rowid: number): UsageRow[]
  usageAll(): UsageRow[]
  usageAfter(afterRowid: number): UsageRow[]
  entriesOfType(type: string): Entry[]
  entriesIn(session: string, type: string, since?: number): Entry[]
}
