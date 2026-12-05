import type { Entry, EntryKind, Trigger } from './contract'
import { conflictOf, live, randomId, retired, topicOf, touched, twinOf } from './entry'

interface Draft {
  id?: string
  kind: EntryKind
  topic: string
  text: string
  supersedes?: string
  ttlDays?: number
}

type Outcome = 'added' | 'edited' | 'reinforced' | 'proposed'

type Authority = 'own' | 'reviewed'

interface Saved {
  entry: Entry
  outcome: Outcome
  changed: Entry[]
  superseded?: Entry
  conflict?: Entry
}

interface Saving {
  entries: Entry[]
  draft: Draft
  trigger: Trigger | undefined
  task: string
  now: number
  authority: Authority
}

const REINFORCING_TASKS = 2

const ownEntry = (entries: Entry[], id: string) => {
  const found = entries.find(entry => entry.id === id && live(entry))
  if (!found) throw new Error(`^${id} isn't in your memory`)
  return found
}

const reinforced = (entry: Entry, { task, now, authority }: Saving): Saved => {
  const tasks = entry.tasks.includes(task) ? entry.tasks : [...entry.tasks, task]
  const recurred = authority === 'own' && entry.status === 'candidate' && tasks.length >= REINFORCING_TASKS
  const status = recurred || entry.status === 'stale' ? 'active' : entry.status
  const next = touched({ ...entry, tasks, status, verifiedAt: now }, now)
  return { entry: next, outcome: 'reinforced', changed: [next] }
}

const replacedBy = ({ entries, draft }: Saving) => {
  if (draft.supersedes) return ownEntry(entries, draft.supersedes)
  if (draft.kind !== 'decision') return undefined
  return entries.findLast(entry => entry.kind === 'decision' && entry.topic === topicOf(draft.topic) && (entry.status === 'active' || entry.status === 'stale'))
}

const placed = (entry: Entry, saving: Saving, outcome: Outcome): Saved => {
  const replaced = replacedBy(saving)
  if (replaced) {
    const next = { ...entry, supersedes: replaced.id, conflicts: null }
    const changed = saving.authority === 'own' ? [next, retired(replaced, saving.now)] : [next]
    return { entry: next, outcome, changed, superseded: replaced }
  }
  const conflict = conflictOf(entry, saving.entries)
  if (!conflict) return { entry, outcome, changed: [entry] }
  const flagged: Entry = { ...entry, conflicts: conflict.id, status: 'candidate' }
  return { entry: flagged, outcome, changed: [flagged], conflict }
}

const statusOf = ({ draft, authority }: Saving) => (authority === 'reviewed' || draft.kind === 'observation' ? 'candidate' : 'active')

const added = (saving: Saving, outcome: Outcome = 'added') => {
  const { draft, trigger, task, now } = saving
  const entry: Entry = {
    id: randomId(),
    kind: draft.kind,
    topic: topicOf(draft.topic),
    text: draft.text.trim(),
    source: 'agent',
    created: now,
    updated: now,
    verifiedAt: now,
    ttlDays: draft.ttlDays ?? null,
    supersedes: null,
    conflicts: null,
    status: statusOf(saving),
    trigger: trigger ?? null,
    tasks: [task],
  }
  return placed(entry, saving, outcome)
}

const proposed = (saving: Saving, id: string) => {
  const before = ownEntry(saving.entries, id)
  const { kind, topic, text } = saving.draft
  const ttlDays = saving.draft.ttlDays ?? before.ttlDays
  const draft: Draft = { kind, topic, text, supersedes: id, ...(ttlDays && { ttlDays }) }
  return added({ ...saving, draft, trigger: saving.trigger ?? before.trigger ?? undefined }, 'proposed')
}

const edited = (saving: Saving, id: string) => {
  const { draft, trigger, now } = saving
  const before = ownEntry(saving.entries, id)
  const entry = touched(
    {
      ...before,
      kind: draft.kind,
      topic: topicOf(draft.topic),
      text: draft.text.trim(),
      ttlDays: draft.ttlDays ?? before.ttlDays,
      trigger: trigger ?? before.trigger,
      verifiedAt: now,
      status: before.status === 'stale' ? 'active' : before.status,
      conflicts: null,
    },
    now,
  )
  return placed(entry, { ...saving, entries: saving.entries.filter(other => other.id !== id) }, 'edited')
}

const save = (saving: Saving): Saved => {
  const { entries, draft, authority } = saving
  if (draft.id) return authority === 'own' ? edited(saving, draft.id) : proposed(saving, draft.id)
  const twin = twinOf(draft.kind, topicOf(draft.topic), draft.text, entries)
  return twin ? reinforced(twin, saving) : added(saving)
}

export { type Authority, type Draft, type Outcome, save, type Saved }
