import { type Entry, type EntryKind, entryKinds } from './contract'
import { ageDays, GENERAL_TOPIC, topicOf } from './entry'

interface Place {
  kind: EntryKind
  topic: string
}

interface Block extends Place {
  lines: string[]
}

interface Parsed extends Place {
  id: string | undefined
  text: string
}

const KIND_TITLES: Record<EntryKind, string> = { rule: 'Rules', decision: 'Decisions', pointer: 'Pointers', observation: 'Observations' }

const HEADING = /^#{1,6}\s+(.+?)\s*#*$/
const ITEM = /^(?:[-*+]|\d+[.)])\s+(.*)$/
const CONTINUATION_INDENT = /^ {1,2}/
const NESTED = /^(?: {2}|\t)/
const ID_MARK = /\s*\^([0-9a-z]{8})$/
const STATUS_MARK = /\s*_\((?:candidate|stale|conflicts)[^)]*\)_$/
const TOPIC_PREFIX = /^([\p{L}\p{N}][\p{L}\p{N} ._/-]{0,39}):\s+([\s\S]+)$/u

const markerOf = (entry: Entry, now: number) => {
  const marks = [
    entry.status === 'candidate' && 'candidate',
    entry.status === 'stale' && `stale, verified ${ageDays(entry, now)}d ago`,
    entry.conflicts && `conflicts with ^${entry.conflicts}`,
  ].filter(Boolean)
  return marks.length ? ` _(${marks.join('; ')})_` : ''
}

const indented = (text: string) =>
  text
    .split('\n')
    .map((line, index) => (index && line.trim() ? `  ${line}` : line))
    .join('\n')

const lineOf = (entry: Entry, now: number) => `- ${entry.topic}: ${indented(entry.text)}${markerOf(entry, now)} ^${entry.id}`

const byCreated = (entries: Entry[]) => entries.toSorted((left, right) => left.created - right.created)

const ofKind = (entries: Entry[], kind: EntryKind) => byCreated(entries.filter(entry => entry.kind === kind))

const ordered = (entries: Entry[]) => entryKinds.flatMap(kind => ofKind(entries, kind))

const documentOf = (entries: Entry[], now: number) =>
  entryKinds
    .map(kind => ofKind(entries, kind))
    .filter(group => group.length)
    .map(group => `## ${KIND_TITLES[group[0]!.kind]}\n\n${group.map(entry => lineOf(entry, now)).join('\n')}`)
    .join('\n\n')

const kindTitled = (title: string) => entryKinds.find(kind => KIND_TITLES[kind].toLowerCase() === title.toLowerCase())

const placeAfter = (title: string, place: Place, start: Place): Place => {
  const kind = kindTitled(title)
  return kind ? { kind, topic: start.topic } : { kind: place.kind, topic: topicOf(title) }
}

const continuesAfter = (lines: string[], index: number) => NESTED.test(lines.slice(index + 1).find(line => line.trim()) ?? '')

const blocksOf = (markdown: string, start: Place) => {
  const blocks: Block[] = []
  const lines = markdown.split(/\r?\n/)
  let place = start
  let open: Block | undefined
  for (const [index, line] of lines.entries()) {
    const heading = line.match(HEADING)
    const item = line.match(ITEM)
    if (heading) {
      place = placeAfter(heading[1]!, place, start)
      open = undefined
    } else if (!line.trim()) {
      if (open && continuesAfter(lines, index)) open.lines.push('')
      else open = undefined
    } else if (item || !open) {
      open = { ...place, lines: [item?.[1] ?? line] }
      blocks.push(open)
    } else open.lines.push(line.replace(CONTINUATION_INDENT, ''))
  }
  return blocks
}

const parsedOf = ({ kind, topic, lines }: Block): Parsed => {
  const raw = lines.join('\n').trim()
  const id = raw.match(ID_MARK)?.[1]
  const text = raw.replace(ID_MARK, '').replace(STATUS_MARK, '').trim()
  const prefixed = text.match(TOPIC_PREFIX)
  return prefixed ? { id, kind, topic: topicOf(prefixed[1]!), text: prefixed[2]!.trim() } : { id, kind, topic, text }
}

const parse = (markdown: string, start: Place = { kind: 'rule', topic: GENERAL_TOPIC }) =>
  blocksOf(markdown, start)
    .map(parsedOf)
    .filter(parsed => parsed.text)

export { byCreated, documentOf, KIND_TITLES, lineOf, ofKind, ordered, parse, type Parsed }
