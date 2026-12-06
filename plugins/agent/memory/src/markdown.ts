import { type Entry, type EntryKind, entryKinds } from './contract'
import { ageDays } from './entry'

const KIND_TITLES: Record<EntryKind, string> = {
  rule: 'Rules',
  decision: 'Decisions',
  pointer: 'Pointers',
  observation: 'Observations',
}

function markerOf(entry: Entry, now: number): string {
  const marks = [
    entry.status === 'candidate' && 'candidate',
    entry.status === 'stale' && `stale, verified ${ageDays(entry, now)}d ago`,
    entry.conflicts && `conflicts with ^${entry.conflicts}`,
  ].filter(Boolean)
  return marks.length ? ` _(${marks.join('; ')})_` : ''
}

function indented(text: string): string {
  return text
    .split('\n')
    .map((line, index) => (index && line.trim() ? `  ${line}` : line))
    .join('\n')
}

function lineOf(entry: Entry, now: number): string {
  return `- ${entry.topic}: ${indented(entry.text)}${markerOf(entry, now)} ^${entry.id}`
}

function byCreated(entries: Entry[]): Entry[] {
  return entries.toSorted((left, right) => left.created - right.created)
}

function ofKind(entries: Entry[], kind: EntryKind): Entry[] {
  return byCreated(entries.filter(entry => entry.kind === kind))
}

function ordered(entries: Entry[]): Entry[] {
  return entryKinds.flatMap(kind => ofKind(entries, kind))
}

export { KIND_TITLES, byCreated, lineOf, ofKind, ordered }
