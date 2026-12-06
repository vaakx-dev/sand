import type { Entry } from '@sand/memory/contract'
import type { Tone } from '@sand/ui-kit/contract'

interface ReviewReason {
  label: string
  tone: Tone
}

interface TopicSection {
  topic: string
  entries: Entry[]
}

const reviewReason = ({ conflicts, status }: Entry): ReviewReason | undefined => {
  if (conflicts) return { label: 'Conflicts', tone: 'warning' }
  if (status === 'stale') return { label: 'Stale', tone: 'warning' }
  if (status === 'candidate') return { label: 'New', tone: 'accent' }
  return undefined
}

const matchesQuery = (entry: Entry, query: string) => {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return entry.text.toLowerCase().includes(needle) || entry.topic.toLowerCase().includes(needle)
}

const topicsOf = (entries: Entry[]) => {
  const seen = new Set<string>()
  const topics: string[] = []
  for (const entry of entries) {
    if (seen.has(entry.topic)) continue
    seen.add(entry.topic)
    topics.push(entry.topic)
  }
  return topics
}

const sectionsOf = (entries: Entry[], query: string): TopicSection[] => {
  const grouped = new Map<string, Entry[]>()
  for (const entry of entries) {
    if (reviewReason(entry) || !matchesQuery(entry, query)) continue
    const bucket = grouped.get(entry.topic)
    if (bucket) bucket.push(entry)
    else grouped.set(entry.topic, [entry])
  }
  return [...grouped.entries()].map(([topic, items]) => ({ topic, entries: items }))
}

const reviewEntriesOf = (entries: Entry[], query: string) =>
  entries.filter(entry => reviewReason(entry) !== undefined && matchesQuery(entry, query))

export { matchesQuery, reviewEntriesOf, reviewReason, sectionsOf, topicsOf, type ReviewReason, type TopicSection }
