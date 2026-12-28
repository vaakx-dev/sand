import { sectionLength } from '@sand/compaction/contract'
import type { ReportRule } from '@sand/prompt/contract'
import type { Entry, EntryKind, Health } from './contract'
import { settled } from './entry'
import { KIND_TITLES, lineOf, ofKind } from './markdown'

interface Group {
  heading: string
  lines: { entry: Entry; text: string }[]
}

const PROMPT_LIMIT = 10_000
const SOFT_LIMIT = 8_000
const FOOTER_ROOM = 400
const OWN_KINDS: EntryKind[] = ['rule', 'decision', 'pointer', 'observation']
const HEADING =
  '## Your memory\n\nYours alone, across all your conversations. Save only preferences, decisions, rules or gotchas that will still change what you do in a month. Never copy or paraphrase loaded global, role or project instructions. For a local exception, save only what differs and where it applies. Never save personal or health information or secrets. Supersede changed guidance and drop obsolete or redundant entries.\n\n'
const SECTION_END = /\n<\/memory>/

function groupsOf(entries: Entry[], now: number): Group[] {
  return OWN_KINDS.map(kind => ({
    heading: `${KIND_TITLES[kind]}:`,
    lines: ofKind(entries, kind).map(entry => ({ entry, text: lineOf(entry, now) })),
  })).filter(group => group.lines.length)
}

function ownGroups(entries: Entry[], now: number): Group[] {
  return groupsOf(entries.filter(settled), now)
}

function fitted(groups: Group[], room: number, report?: ReportRule): { kept: string[]; omitted: number } {
  const kept: string[] = []
  let used = 0
  let shown = 0
  for (const { heading, lines } of groups) {
    let headed = false
    for (const { entry, text: line } of lines) {
      const added = (headed ? 0 : heading.length + 1) + line.length + 1
      if (used + added > room) continue
      if (entry.kind === 'rule') report?.(entry.text, `^${entry.id}`)
      kept.push(...(headed ? [line] : [heading, line]))
      used += added
      headed = true
      shown++
    }
  }
  const total = groups.reduce((sum, group) => sum + group.lines.length, 0)
  return { kept, omitted: total - shown }
}

function ownChars(entries: Entry[], now: number): number {
  return ownGroups(entries, now).reduce((sum, group) => sum + group.lines.map(line => line.text).join('\n').length, 0)
}

function overBudget(entries: Entry[], now: number): boolean {
  return ownChars(entries, now) > SOFT_LIMIT
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

function footerOf(entries: Entry[], now: number, omitted: number): string[] {
  const candidates = entries.filter(entry => entry.status === 'candidate').length
  const stale = entries.filter(entry => entry.status === 'stale').length
  return [
    candidates && `${plural(candidates, 'candidate waits', 'candidates wait')} to recur in another task or be confirmed.`,
    stale && `${plural(stale, 'entry is', 'entries are')} stale or due for revisit: keep, edit, or drop.`,
    overBudget(entries, now) && `Your memory is over its ${SOFT_LIMIT.toLocaleString('en')} character budget: merge or drop entries.`,
    omitted && `${plural(omitted, 'more entry is', 'more entries are')} not shown: search memory for them.`,
  ].filter((line): line is string => Boolean(line))
}

function memorySection(entries: Entry[], now: number, report?: ReportRule): string {
  const head = `${HEADING}<memory>\n`
  const tail = '\n</memory>'
  const { kept, omitted } = fitted(ownGroups(entries, now), PROMPT_LIMIT - head.length - tail.length - FOOTER_ROOM, report)
  const body = [...kept, ...footerOf(entries, now, omitted)].join('\n') || 'Nothing saved yet.'
  return `${head}${body}${tail}`
}

function memorySectionLength(system: string): number {
  return sectionLength(system, HEADING, SECTION_END)
}

function healthOf(entries: Entry[], now: number): Health {
  const count = (status: Entry['status']) => entries.filter(entry => entry.status === status).length
  return {
    active: count('active'),
    candidate: count('candidate'),
    stale: count('stale'),
    conflicts: entries.filter(entry => entry.conflicts && entry.status !== 'retired').length,
    consolidate: overBudget(entries, now),
  }
}

export { PROMPT_LIMIT, SOFT_LIMIT, healthOf, memorySection, memorySectionLength, overBudget }
