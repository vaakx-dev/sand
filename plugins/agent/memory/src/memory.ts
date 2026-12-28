import type { Agents } from '@sand/agents/contract'
import type { Conversation } from '@sand/engine/contract'
import type { ReportRule } from '@sand/prompt/contract'
import type { ToolContext } from '@sand/tools/contract'
import { keyedSerial } from '@sand/util'
import { assertMemoryRole, type Entry, hasMemory, type Memory, type MemoryChange, type MemoryEntries, type MemorySaveInput, type Origin } from './contract'
import { conflictOf, live, randomId, topicOf, touched } from './entry'
import { type Action, acted, current, hashesOf, locator, purgeBefore, tidy, triggerAt } from './lifecycle'
import { ordered } from './markdown'
import { healthOf, memorySection, overBudget } from './prompt'
import { type Draft, save } from './save'
import type { Store } from './store'
import type { Remembering } from './tool'

interface MemoryOptions {
  store: Store
  agents: Pick<Agents, 'get'>
  changed(change: MemoryChange): void
}

interface Tidied {
  agents: number
  faded: number
  staled: number
  flagged: number
  purged: number
  consolidate: string[]
}

const MOST_SUPERSEDED = 10

function supersededIn(entries: Entry[]): { old: Entry; now: Entry }[] {
  const byId = new Map(entries.map(entry => [entry.id, entry]))
  return entries.flatMap(entry => {
    const old = entry.supersedes ? byId.get(entry.supersedes) : undefined
    return live(entry) && old?.kind === 'decision' && old.status === 'retired' ? [{ old, now: entry }] : []
  })
}

function createMemory({ store, agents, changed }: MemoryOptions) {
  const deferred = new Map<string, { turn: string; before: string; after: string }>()
  const serial = keyedSerial()

  const requireAgent = (agentId: string) => {
    const agent = agents.get(agentId)
    if (!agent) throw new Error(`No agent ${agentId}`)
    assertMemoryRole(agent.role)
    return agent
  }

  const memoryAgent = (conversation: Conversation) => {
    const agent = agents.get(conversation.id)
    return agent && hasMemory(agent.role) ? agent : undefined
  }

  const locate = (agentId: string) => locator(agents.get(agentId)?.cwd)

  const present = (agentId: string) => current(store.entries(agentId), Date.now(), locate(agentId))

  const listing = async (agentId: string): Promise<MemoryEntries> => {
    const entries = await present(agentId)
    return { agentId, entries: ordered(entries.filter(live)), health: healthOf(entries, Date.now()), etag: store.etag(agentId) }
  }

  const revisionOf = (agentId: string, turn: string) => {
    const current = store.etag(agentId)
    const own = deferred.get(agentId)
    return own?.turn === turn && own.after === current ? own.before : current
  }

  const commit = async (agentId: string, entries: Entry[], origin: Origin, deferForTurn?: string): Promise<MemoryEntries> => {
    if (!entries.length) return listing(agentId)
    const before = deferForTurn && entries.every(live) ? revisionOf(agentId, deferForTurn) : undefined
    const after = store.apply(agentId, entries, crypto.randomUUID())
    if (deferForTurn && before !== undefined) deferred.set(agentId, { turn: deferForTurn, before, after })
    else deferred.delete(agentId)
    const snapshot = await listing(agentId)
    changed({ ...snapshot, origin })
    return snapshot
  }

  const act = async (agentId: string, id: string, action: Action, origin: Origin, turn?: string) =>
    commit(agentId, await acted({ entries: store.entries(agentId), id, action, now: Date.now(), locate: locate(agentId) }), origin, turn)

  const putEntry = (input: MemorySaveInput): Entry => {
    const now = Date.now()
    const entries = store.entries(input.agentId)
    const topic = topicOf(input.topic)
    const text = input.text.trim()
    let next: Entry
    if (input.id) {
      const before = entries.find(entry => entry.id === input.id && live(entry))
      if (!before) throw new Error(`No entry ${input.id} in memory`)
      next = touched({ ...before, kind: input.kind, topic, text, source: 'user', verifiedAt: now, status: 'active', conflicts: null }, now)
    } else {
      next = {
        id: randomId(),
        kind: input.kind,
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
      }
    }
    const others = entries.filter(entry => live(entry) && entry.id !== next.id)
    const conflicts = conflictOf(next, others)?.id ?? null
    return conflicts ? { ...next, conflicts } : next
  }

  const tidyAgent = async (agentId: string, now: number) => {
    const entries = store.entries(agentId)
    const result = tidy(entries, now, await hashesOf(entries, locate(agentId)))
    await commit(agentId, result.changed, 'tidy')
    return { ...result, consolidate: overBudget(store.entries(agentId), now) }
  }

  const tidyAll = async (): Promise<Tidied | undefined> => {
    const now = Date.now()
    const purged = store.purge(purgeBefore(now), now)
    const agentIds = store.pending()
    if (!agentIds.length && !purged) return undefined
    const results = await Promise.all(agentIds.map(agentId => serial(agentId, () => tidyAgent(agentId, now))))
    const sum = (count: (result: (typeof results)[number]) => number) => results.reduce((total, result) => total + count(result), 0)
    return {
      agents: agentIds.length,
      faded: sum(result => result.faded),
      staled: sum(result => result.staled),
      flagged: sum(result => result.flagged),
      purged,
      consolidate: agentIds.filter((_, index) => results[index]!.consolidate),
    }
  }

  const memory: Memory = {
    async list(agentId) {
      requireAgent(agentId)
      return serial(agentId, () => listing(agentId))
    },
    async save(input) {
      requireAgent(input.agentId)
      return serial(input.agentId, async () => {
        const entry = putEntry(input)
        const snapshot = await commit(input.agentId, [entry], 'user')
        return { entry, ...snapshot }
      })
    },
    async drop(agentId, id) {
      requireAgent(agentId)
      return serial(agentId, () => act(agentId, id, 'drop', 'user'))
    },
    async keep(agentId, id) {
      requireAgent(agentId)
      return serial(agentId, () => act(agentId, id, 'keep', 'user'))
    },
    forget(agentId) {
      deferred.delete(agentId)
      store.forget(agentId)
    },
  }

  const brief = async (conversation: Conversation, report?: ReportRule) => {
    const agent = memoryAgent(conversation)
    if (!agent) return undefined
    return memorySection(await present(agent.id), Date.now(), report)
  }

  const revision = (conversation: Conversation, turn: string) => {
    const agent = memoryAgent(conversation)
    return agent && revisionOf(agent.id, turn)
  }

  const superseded = (conversation: Conversation) => {
    const agent = memoryAgent(conversation)
    if (!agent) return []
    return supersededIn(store.entries(agent.id))
      .toSorted((left, right) => right.now.updated - left.now.updated)
      .slice(0, MOST_SUPERSEDED)
  }

  const remembering = (conversation: Conversation, { turn }: Pick<ToolContext, 'turn'>): Remembering => {
    const agent = memoryAgent(conversation)
    if (!agent) throw new Error('This conversation has no private memory')
    const agentId = agent.id
    const task = `${conversation.id}/${turn}`
    return {
      save: (draft: Draft, file: string | undefined) =>
        serial(agentId, async () => {
          const trigger = file === undefined ? undefined : await triggerAt(agent.cwd, file)
          const saved = save({ entries: store.entries(agentId), draft, trigger, task, now: Date.now() })
          await commit(agentId, saved.changed, 'agent', saved.outcome === 'edited' ? undefined : turn)
          return saved
        }),
      drop: id => serial(agentId, async () => void (await act(agentId, id, 'drop', 'agent'))),
      keep: id => serial(agentId, async () => void (await act(agentId, id, 'keep', 'agent', turn))),
      search: query => serial(agentId, async () => store.search(agentId, query)),
    }
  }

  return {
    memory,
    brief,
    revision,
    superseded,
    remembering,
    tidy: tidyAll,
    active: (conversation: Conversation) => memoryAgent(conversation) !== undefined,
  }
}

export { type Tidied, createMemory }
