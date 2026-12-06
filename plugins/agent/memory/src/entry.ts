import type { Entry, EntryKind } from './contract'

type Relation = 'same' | 'opposite' | 'apart'

const DAY_MS = 86_400_000
const ID_LENGTH = 8
const TOPIC_LIMIT = 40
const GENERAL_TOPIC = 'general'
const SAME_OVERLAP = 0.8
const OPPOSITE_OVERLAP = 0.5
const NEGATIONS = new Set(['no', 'not', 'never', 'dont', 'doesnt', 'didnt', 'isnt', 'arent', 'wont', 'cant', 'cannot', 'shouldnt', 'mustnt', 'avoid', 'without', 'stop'])

function randomId(): string {
  return [...crypto.getRandomValues(new Uint8Array(ID_LENGTH))].map(byte => (byte % 36).toString(36)).join('')
}

function topicOf(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N} ._/-]+/gu, ' ')
      .replace(/^[ ._/-]+/, '')
      .replace(/\s+/g, ' ')
      .slice(0, TOPIC_LIMIT)
      .trim() || GENERAL_TOPIC
  )
}

function nextVersion(previous: number, now: number): number {
  return Math.max(now, previous + 1)
}

function expired({ ttlDays, verifiedAt }: Entry, now: number): boolean {
  return ttlDays !== null && now > verifiedAt + ttlDays * DAY_MS
}

function ageDays({ verifiedAt }: Entry, now: number): number {
  return Math.floor((now - verifiedAt) / DAY_MS)
}

function live(entry: Entry): boolean {
  return entry.status !== 'retired'
}

function settled(entry: Entry): boolean {
  return entry.status === 'active' || entry.status === 'stale'
}

function wordsOf(text: string): string[] {
  return text.toLowerCase().replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) ?? []
}

function negated(words: string[]): boolean {
  return words.some(word => NEGATIONS.has(word))
}

function overlap(left: string[], right: string[]): number {
  const meaning = (words: string[]) => new Set(words.filter(word => !NEGATIONS.has(word)))
  const [ours, theirs] = [meaning(left), meaning(right)]
  const shared = [...ours].filter(word => theirs.has(word)).length
  return shared / (new Set([...ours, ...theirs]).size || 1)
}

function relation(left: string, right: string): Relation {
  const [ours, theirs] = [wordsOf(left), wordsOf(right)]
  const share = overlap(ours, theirs)
  if (negated(ours) !== negated(theirs)) return share >= OPPOSITE_OVERLAP ? 'opposite' : 'apart'
  return share >= SAME_OVERLAP ? 'same' : 'apart'
}

function opposed(entry: Entry, other: Entry): boolean {
  if (other.kind !== entry.kind || other.topic !== entry.topic || !settled(other)) return false
  if (entry.kind === 'decision') return relation(entry.text, other.text) !== 'same'
  return entry.kind === 'rule' && relation(entry.text, other.text) === 'opposite'
}

function conflictOf(entry: Entry, others: Entry[]): Entry | undefined {
  return others.find(other => other.id !== entry.id && opposed(entry, other))
}

function twinOf(kind: EntryKind, topic: string, text: string, entries: Entry[]): Entry | undefined {
  return entries.find(entry => live(entry) && entry.kind === kind && entry.topic === topic && relation(entry.text, text) === 'same')
}

function touched(entry: Entry, now: number): Entry {
  return { ...entry, updated: nextVersion(entry.updated, now) }
}

function retired(entry: Entry, now: number): Entry {
  return touched({ ...entry, status: 'retired' }, now)
}

export { DAY_MS, ageDays, conflictOf, expired, live, randomId, relation, retired, settled, topicOf, touched, twinOf }
