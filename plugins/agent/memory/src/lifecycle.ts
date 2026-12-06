import { isAbsolute, join, relative } from 'node:path'
import type { Entry, Trigger } from './contract'
import { DAY_MS, conflictOf, expired, live, retired, settled, touched } from './entry'
import { byCreated } from './markdown'

type Hashes = Map<string, string>
type Action = 'keep' | 'drop'
type Locate = (path: string) => string | undefined

interface Acting {
  entries: Entry[]
  id: string
  action: Action
  now: number
  locate: Locate
}

interface Tidy {
  changed: Entry[]
  faded: number
  staled: number
  flagged: number
}

const FADE_DAYS = 14
const RETIRED_KEPT_DAYS = 30
const MISSING = 'missing'

async function fileHash(path: string): Promise<string> {
  const file = Bun.file(path)
  return (await file.exists()) ? Bun.hash(await file.arrayBuffer()).toString(36) : MISSING
}

function locator(root: string | undefined): Locate {
  return path => (isAbsolute(path) ? path : root && join(root, path))
}

function storedPath(root: string | undefined, file: string): string {
  const inside = root === undefined ? undefined : relative(root, file)
  return inside && !inside.startsWith('..') && !isAbsolute(inside) ? inside.replaceAll('\\', '/') : file
}

async function triggerAt(root: string | undefined, file: string): Promise<Trigger> {
  return { path: storedPath(root, file), hash: await fileHash(file) }
}

async function hashesOf(entries: Entry[], locate: Locate): Promise<Hashes> {
  const paths = [...new Set(entries.flatMap(entry => (entry.trigger && live(entry) ? [entry.trigger.path] : [])))]
  const located = paths.flatMap(path => {
    const file = locate(path)
    return file === undefined ? [] : [[path, file] as const]
  })
  return new Map(await Promise.all(located.map(async ([path, file]) => [path, await fileHash(file)] as const)))
}

async function refreshedTrigger(entry: Entry, locate: Locate): Promise<Trigger | null> {
  const file = entry.trigger && locate(entry.trigger.path)
  return entry.trigger && file ? { path: entry.trigger.path, hash: await fileHash(file) } : entry.trigger
}

async function kept(entry: Entry, entries: Entry[], now: number, locate: Locate): Promise<Entry[]> {
  const rival = entries.find(other => other.id !== entry.id && live(other) && (other.id === entry.conflicts || other.id === entry.supersedes))
  const trigger = await refreshedTrigger(entry, locate)
  const next = touched({ ...entry, status: 'active', verifiedAt: now, trigger, conflicts: null, ...(rival && { supersedes: rival.id }) }, now)
  return rival ? [next, retired(rival, now)] : [next]
}

async function acted({ entries, id, action, now, locate }: Acting): Promise<Entry[]> {
  const entry = entries.find(found => found.id === id && live(found))
  if (!entry) throw new Error(`No entry ${id} in this memory`)
  return action === 'keep' ? kept(entry, entries, now, locate) : [retired(entry, now)]
}

function faded(entry: Entry, now: number): boolean {
  return entry.status === 'candidate' && now - entry.created > FADE_DAYS * DAY_MS
}

function fileChanged({ trigger }: Entry, hashes: Hashes): boolean {
  return !!trigger && hashes.has(trigger.path) && hashes.get(trigger.path) !== trigger.hash
}

function outdated(entry: Entry, now: number, hashes: Hashes): boolean {
  return entry.status === 'active' && (expired(entry, now) || fileChanged(entry, hashes))
}

async function current(entries: Entry[], now: number, locate: Locate): Promise<Entry[]> {
  const hashes = await hashesOf(entries, locate)
  return entries.map(entry => (outdated(entry, now, hashes) ? { ...entry, status: 'stale' as const } : entry))
}

function contradicted(entries: Entry[]): Entry[] {
  const ordered = byCreated(entries.filter(settled))
  return ordered.flatMap((entry, index) => {
    const rival = entry.conflicts ? undefined : conflictOf(entry, ordered.slice(0, index))
    return rival ? [{ ...entry, conflicts: rival.id }] : []
  })
}

function aged(entry: Entry, now: number, hashes: Hashes): Entry {
  if (faded(entry, now)) return { ...entry, status: 'retired' }
  if (outdated(entry, now, hashes)) return { ...entry, status: 'stale' }
  return entry
}

function tidy(entries: Entry[], now: number, hashes: Hashes): Tidy {
  const agedEntries = entries.map(entry => aged(entry, now, hashes))
  const flags = new Map(contradicted(agedEntries).map(entry => [entry.id, entry]))
  const next = agedEntries.map(entry => flags.get(entry.id) ?? entry)
  const moved = (status: Entry['status']) => next.filter((entry, index) => entry.status === status && entries[index]!.status !== status).length
  const changed = next.filter((entry, index) => entry !== entries[index]).map(entry => touched(entry, now))
  return { changed, faded: moved('retired'), staled: moved('stale'), flagged: flags.size }
}

function purgeBefore(now: number): number {
  return now - RETIRED_KEPT_DAYS * DAY_MS
}

export { type Action, type Locate, acted, current, hashesOf, locator, purgeBefore, tidy, triggerAt }
