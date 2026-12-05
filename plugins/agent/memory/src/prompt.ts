import { sectionLength } from '@sand/compaction/contract'
import type { Entry, EntryKind, Health, MemorySpace } from './contract'
import { live, settled } from './entry'
import { KIND_TITLES, lineOf, ofKind } from './markdown'

type ShelfRole = 'read' | 'keep'

interface Shelf {
  title: string
  entries: Entry[]
  role: ShelfRole
}

interface Brief {
  space: MemorySpace
  own: Entry[]
  shelves: Shelf[]
  now: number
}

interface Group {
  heading: string
  lines: string[]
}

const PROMPT_LIMIT = 10_000
const SOFT_LIMIT = 8_000
const FOOTER_ROOM = 400
const OWN_KINDS: EntryKind[] = ['rule', 'decision', 'pointer', 'observation']
const SHELF_KINDS: Record<ShelfRole, EntryKind[]> = { read: ['rule', 'decision', 'pointer'], keep: OWN_KINDS }
const SHELF_SHOWS: Record<ShelfRole, (entry: Entry) => boolean> = { read: settled, keep: live }
const SHELF_TITLES: Record<ShelfRole, string> = { read: 'Read-only, from', keep: 'You look after' }
const SECTION_END = /\n<\/memory>/

const groupsOf = (entries: Entry[], kinds: EntryKind[], now: number): Group[] =>
  kinds
    .map(kind => ({ heading: `${KIND_TITLES[kind]}:`, lines: ofKind(entries, kind).map(entry => lineOf(entry, now)) }))
    .filter(group => group.lines.length)

const shelfGroups = ({ title, entries, role }: Shelf, now: number) =>
  groupsOf(entries.filter(SHELF_SHOWS[role]), SHELF_KINDS[role], now).map((group, index) =>
    index ? group : { ...group, heading: `${SHELF_TITLES[role]} ${title}:\n${group.heading}` },
  )

const fitted = (groups: Group[], room: number) => {
  const kept: string[] = []
  let used = 0
  let shown = 0
  for (const { heading, lines } of groups) {
    let headed = false
    for (const line of lines) {
      const added = (headed ? 0 : heading.length + 1) + line.length + 1
      if (used + added > room) continue
      kept.push(...(headed ? [line] : [heading, line]))
      used += added
      headed = true
      shown++
    }
  }
  const total = groups.reduce((sum, group) => sum + group.lines.length, 0)
  return { kept, omitted: total - shown }
}

const ownGroups = (own: Entry[], now: number) => groupsOf(own.filter(settled), OWN_KINDS, now)

const ownChars = (own: Entry[], now: number) => ownGroups(own, now).reduce((sum, group) => sum + group.lines.join('\n').length, 0)

const overBudget = (own: Entry[], now: number) => ownChars(own, now) > SOFT_LIMIT

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

const candidatesIn = (entries: Entry[]) => entries.filter(entry => entry.status === 'candidate').length

const awaitingKeep = (shelves: Shelf[]) =>
  shelves.flatMap(({ title, entries, role }) => {
    const candidates = role === 'keep' ? candidatesIn(entries) : 0
    return candidates ? [`${plural(candidates, 'candidate', 'candidates')} in ${title} wait for you to keep or drop.`] : []
  })

const footerOf = ({ own, shelves, now }: Brief, omitted: number) => {
  const candidates = candidatesIn(own)
  return [
    candidates && `${plural(candidates, 'candidate waits', 'candidates wait')} to recur in another task or be confirmed.`,
    ...awaitingKeep(shelves),
    overBudget(own, now) && `Your memory is over its ${SOFT_LIMIT.toLocaleString('en')} character budget: merge or drop entries.`,
    omitted && `${plural(omitted, 'more entry is', 'more entries are')} not shown: search memory for them.`,
  ].filter(Boolean)
}

const headingOf = (space: MemorySpace) => `## ${space.title}\n\n${space.about}\n\n`

const memorySection = (brief: Brief) => {
  const { space, own, shelves, now } = brief
  const head = `${headingOf(space)}<memory>\n`
  const tail = '\n</memory>'
  const groups = [...ownGroups(own, now), ...shelves.flatMap(shelf => shelfGroups(shelf, now))]
  const { kept, omitted } = fitted(groups, PROMPT_LIMIT - head.length - tail.length - FOOTER_ROOM)
  const body = [...kept, ...footerOf(brief, omitted)].join('\n') || 'Nothing saved yet.'
  return `${head}${body}${tail}`
}

const memorySectionLength = (system: string, space: MemorySpace) => sectionLength(system, headingOf(space), SECTION_END)

const healthOf = (entries: Entry[], now: number): Health => {
  const count = (status: Entry['status']) => entries.filter(entry => entry.status === status).length
  return {
    active: count('active'),
    candidate: count('candidate'),
    stale: count('stale'),
    conflicts: entries.filter(entry => entry.conflicts && entry.status !== 'retired').length,
    consolidate: overBudget(entries, now),
  }
}

export { healthOf, memorySection, memorySectionLength, overBudget, type ShelfRole }
