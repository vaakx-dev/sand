import type { Entry } from './contract'
import { conflictOf, live, randomId, retired, touched } from './entry'
import { documentOf, type Parsed, parse } from './markdown'

interface Revising {
  entries: Entry[]
  text: string
  now: number
}

const differs = (entry: Entry, { kind, topic, text }: Parsed) => entry.kind !== kind || entry.topic !== topic || entry.text !== text

const written = ({ kind, topic, text }: Parsed, now: number): Entry => ({
  id: randomId(),
  kind,
  topic,
  text,
  source: 'user',
  created: now,
  updated: now,
  verifiedAt: now,
  ttlDays: null,
  supersedes: null,
  conflicts: null,
  status: 'active',
  trigger: null,
  tasks: [],
})

const rewritten = (entry: Entry, { kind, topic, text }: Parsed, now: number) =>
  touched({ ...entry, kind, topic, text, verifiedAt: now, status: entry.status === 'stale' ? 'active' : entry.status }, now)

const matched = (parsed: Parsed[], shown: Map<string, Entry>) => {
  const claimed = new Set<string>()
  return parsed.map(line => {
    const entry = line.id === undefined || claimed.has(line.id) ? undefined : shown.get(line.id)
    if (entry) claimed.add(entry.id)
    return { line, entry }
  })
}

const flagged = (entry: Entry, result: Entry[]) => {
  const conflicts = conflictOf(entry, result)?.id ?? null
  return conflicts === entry.conflicts ? entry : { ...entry, conflicts }
}

const revise = ({ entries, text, now }: Revising) => {
  const shown = new Map(entries.filter(live).map(entry => [entry.id, entry]))
  const lines = matched(parse(text), shown)
  const kept = new Set(lines.flatMap(({ entry }) => (entry ? [entry.id] : [])))
  const edits = lines.flatMap(({ line, entry }) => {
    if (!entry) return [written(line, now)]
    return differs(entry, line) ? [rewritten(entry, line, now)] : []
  })
  const edited = new Map(edits.map(edit => [edit.id, edit]))
  const dropped = [...shown.values()].filter(entry => !kept.has(entry.id)).map(entry => retired(entry, now))
  const untouched = [...shown.values()].filter(entry => kept.has(entry.id) && !edited.has(entry.id))
  const flaggedEdits = edits.map((edit, index) => flagged(edit, [...untouched, ...edits.slice(0, index)]))
  return [...flaggedEdits, ...dropped]
}

const documentText = (entries: Entry[], now: number) => documentOf(entries.filter(live), now)

export { documentText, revise }
