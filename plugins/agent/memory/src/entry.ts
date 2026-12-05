import type { Entry, EntryKind, Version } from './contract'

type Relation = 'same' | 'opposite' | 'apart'

const DAY_MS = 86_400_000
const ID_LENGTH = 8
const TOPIC_LIMIT = 40
const GENERAL_TOPIC = 'general'
const SAME_OVERLAP = 0.8
const OPPOSITE_OVERLAP = 0.5
const NEGATIONS = new Set(['no', 'not', 'never', 'dont', 'doesnt', 'didnt', 'isnt', 'arent', 'wont', 'cant', 'cannot', 'shouldnt', 'mustnt', 'avoid', 'without', 'stop'])

const randomId = () => [...crypto.getRandomValues(new Uint8Array(ID_LENGTH))].map(byte => (byte % 36).toString(36)).join('')

const stableId = (seed: string) => Bun.hash(seed).toString(36).padStart(ID_LENGTH, '0').slice(-ID_LENGTH)

const topicOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ._/-]+/gu, ' ')
    .replace(/^[ ._/-]+/, '')
    .replace(/\s+/g, ' ')
    .slice(0, TOPIC_LIMIT)
    .trim() || GENERAL_TOPIC

const nextVersion = (previous: number, now: number) => Math.max(now, previous + 1)

const versionOf = (entry: Entry): Version => ({ at: entry.updated, hash: Bun.hash(JSON.stringify(entry)).toString(36) })

const expired = ({ ttlDays, verifiedAt }: Entry, now: number) => ttlDays !== null && now > verifiedAt + ttlDays * DAY_MS


const ageDays = ({ verifiedAt }: Entry, now: number) => Math.floor((now - verifiedAt) / DAY_MS)

const live = (entry: Entry) => entry.status !== 'retired'

const settled = (entry: Entry) => entry.status === 'active' || entry.status === 'stale'

const wordsOf = (text: string) => text.toLowerCase().replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) ?? []

const negated = (words: string[]) => words.some(word => NEGATIONS.has(word))

const overlap = (left: string[], right: string[]) => {
  const meaning = (words: string[]) => new Set(words.filter(word => !NEGATIONS.has(word)))
  const [ours, theirs] = [meaning(left), meaning(right)]
  const shared = [...ours].filter(word => theirs.has(word)).length
  return shared / (new Set([...ours, ...theirs]).size || 1)
}

const relation = (left: string, right: string): Relation => {
  const [ours, theirs] = [wordsOf(left), wordsOf(right)]
  const share = overlap(ours, theirs)
  if (negated(ours) !== negated(theirs)) return share >= OPPOSITE_OVERLAP ? 'opposite' : 'apart'
  return share >= SAME_OVERLAP ? 'same' : 'apart'
}

const opposed = (entry: Entry, other: Entry) => {
  if (other.kind !== entry.kind || other.topic !== entry.topic || !settled(other)) return false
  if (entry.kind === 'decision') return relation(entry.text, other.text) !== 'same'
  return entry.kind === 'rule' && relation(entry.text, other.text) === 'opposite'
}

const conflictOf = (entry: Entry, others: Entry[]) => others.find(other => other.id !== entry.id && opposed(entry, other))

const twinOf = (kind: EntryKind, topic: string, text: string, entries: Entry[]) =>
  entries.find(entry => live(entry) && entry.kind === kind && entry.topic === topic && relation(entry.text, text) === 'same')

const touched = (entry: Entry, now: number): Entry => ({ ...entry, updated: nextVersion(entry.updated, now) })

const retired = (entry: Entry, now: number): Entry => touched({ ...entry, status: 'retired' }, now)

export { ageDays, conflictOf, DAY_MS, GENERAL_TOPIC, live, nextVersion, randomId, relation, retired, settled, stableId, expired, topicOf, touched, twinOf, versionOf }
