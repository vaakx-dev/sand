import { isAbsolute, join, relative } from 'node:path'
import type { Entry, EntryAction, Trigger } from './contract'
import { conflictOf, DAY_MS, expired, live, retired, settled, touched } from './entry'
import { byCreated } from './markdown'

type Hashes = Map<string, string>

type Settable = Exclude<EntryAction, 'undo'>

type Locate = (path: string) => string | undefined

interface Acting {
  entries: Entry[]
  id: string
  action: Settable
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

const fileHash = async (path: string) => {
  const file = Bun.file(path)
  return (await file.exists()) ? Bun.hash(await file.arrayBuffer()).toString(36) : MISSING
}

const locator =
  (root: string | undefined): Locate =>
  path =>
    isAbsolute(path) ? path : root && join(root, path)

const storedPath = (root: string | undefined, file: string) => {
  const inside = root === undefined ? undefined : relative(root, file)
  return inside && !inside.startsWith('..') && !isAbsolute(inside) ? inside.replaceAll('\\', '/') : file
}

const triggerAt = async (root: string | undefined, file: string): Promise<Trigger> => ({ path: storedPath(root, file), hash: await fileHash(file) })

const hashesOf = async (entries: Entry[], locate: Locate): Promise<Hashes> => {
  const paths = [...new Set(entries.flatMap(entry => (entry.trigger && live(entry) ? [entry.trigger.path] : [])))]
  const located = paths.flatMap(path => {
    const file = locate(path)
    return file === undefined ? [] : [[path, file] as const]
  })
  return new Map(await Promise.all(located.map(async ([path, file]) => [path, await fileHash(file)] as const)))
}

const kept = (entry: Entry, entries: Entry[], now: number) => {
  const rival = entries.find(other => other.id !== entry.id && live(other) && (other.id === entry.conflicts || other.id === entry.supersedes))
  const next = touched({ ...entry, status: 'active', verifiedAt: now, conflicts: null, ...(rival && { supersedes: rival.id }) }, now)
  return rival ? [next, retired(rival, now)] : [next]
}

const rechecked = async (entry: Entry, now: number, locate: Locate) => {
  const file = entry.trigger && locate(entry.trigger.path)
  const trigger = entry.trigger && file ? { path: entry.trigger.path, hash: await fileHash(file) } : entry.trigger
  return [touched({ ...entry, verifiedAt: now, trigger, status: entry.status === 'stale' ? 'active' : entry.status }, now)]
}

const acted = async ({ entries, id, action, now, locate }: Acting) => {
  const entry = entries.find(found => found.id === id && live(found))
  if (!entry) throw new Error(`No entry ${id} in this memory`)
  switch (action) {
    case 'keep':
      return kept(entry, entries, now)
    case 'drop':
      return [retired(entry, now)]
    case 'recheck':
      return rechecked(entry, now, locate)
  }
}

const faded = (entry: Entry, now: number) => entry.status === 'candidate' && now - entry.created > FADE_DAYS * DAY_MS

const fileChanged = ({ trigger }: Entry, hashes: Hashes) => !!trigger && hashes.has(trigger.path) && hashes.get(trigger.path) !== trigger.hash

const outdated = (entry: Entry, now: number, hashes: Hashes) => entry.status === 'active' && (expired(entry, now) || fileChanged(entry, hashes))

const current = async (entries: Entry[], now: number, locate: Locate) => {
  const hashes = await hashesOf(entries, locate)
  return entries.map(entry => (outdated(entry, now, hashes) ? { ...entry, status: 'stale' as const } : entry))
}

const contradicted = (entries: Entry[]) => {
  const ordered = byCreated(entries.filter(settled))
  return ordered.flatMap((entry, index) => {
    const rival = entry.conflicts ? undefined : conflictOf(entry, ordered.slice(0, index))
    return rival ? [{ ...entry, conflicts: rival.id }] : []
  })
}

const aged = (entry: Entry, now: number, hashes: Hashes): Entry => {
  if (faded(entry, now)) return { ...entry, status: 'retired' }
  if (outdated(entry, now, hashes)) return { ...entry, status: 'stale' }
  return entry
}

const tidy = (entries: Entry[], now: number, hashes: Hashes): Tidy => {
  const agedEntries = entries.map(entry => aged(entry, now, hashes))
  const flags = new Map(contradicted(agedEntries).map(entry => [entry.id, entry]))
  const next = agedEntries.map(entry => flags.get(entry.id) ?? entry)
  const moved = (status: Entry['status']) => next.filter((entry, index) => entry.status === status && entries[index]!.status !== status).length
  const changed = next.filter((entry, index) => entry !== entries[index]).map(entry => touched(entry, now))
  return { changed, faded: moved('retired'), staled: moved('stale'), flagged: flags.size }
}

const purgeBefore = (now: number) => now - RETIRED_KEPT_DAYS * DAY_MS

export { acted, current, hashesOf, type Locate, locator, purgeBefore, tidy, triggerAt }
