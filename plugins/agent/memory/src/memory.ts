import type { Conversation } from '@sand/engine/contract'
import type { ToolContext } from '@sand/tools/contract'
import { keyedSerial } from '@sand/util'
import {
  type Entry,
  type EntryAction,
  type EntryPut,
  type Keepers,
  type Layer,
  type Layers,
  type Memory,
  type MemoryChange,
  type MemoryRef,
  type MemorySpace,
  newer,
  type Origin,
  type Tidied,
} from './contract'
import { documentText, revise } from './document'
import { conflictOf, live, randomId, settled, topicOf, touched, versionOf } from './entry'
import { legacyEntries, setAsideLegacy } from './legacy'
import { ordered } from './markdown'
import { acted, current, hashesOf, locator, purgeBefore, tidy, triggerAt } from './lifecycle'
import { healthOf, memorySection, overBudget, type ShelfRole } from './prompt'
import { type Authority, type Draft, save } from './save'
import type { Store } from './store'
import type { Found, Remembering } from './tool'

interface MemoryOptions {
  store: Store
  changed(ref: MemoryRef, change: MemoryChange): void
}

interface Seen {
  ref: MemoryRef
  etag: string
}

interface Placed {
  space: MemorySpace
  ref: MemoryRef
}

const MOST_SUPERSEDED = 10

const keyOf = ({ space, id }: MemoryRef) => `${space}/${id}`

const sameRef = (left: MemoryRef, right: MemoryRef) => left.space === right.space && left.id === right.id

const supersededIn = (entries: Entry[]) => {
  const byId = new Map(entries.map(entry => [entry.id, entry]))
  return entries.flatMap(entry => {
    const old = entry.supersedes ? byId.get(entry.supersedes) : undefined
    return live(entry) && old?.kind === 'decision' && old.status === 'retired' ? [{ old, now: entry }] : []
  })
}

const createMemory = ({ store, changed }: MemoryOptions) => {
  const spaces = new Map<string, MemorySpace>()
  const layerSources = new Set<Layers>()
  const keeperSources = new Set<Keepers>()
  const readying = new Map<string, Promise<void>>()
  const briefs = new Map<string, Map<string, Seen>>()
  const serial = keyedSerial()

  const spaceOf = (name: string) => {
    const found = spaces.get(name)
    if (!found) throw new Error(`No memory space ${name}`)
    return found
  }

  const commit = (ref: MemoryRef, entries: Entry[], origin: Origin) => {
    if (!entries.length) return store.etag(ref)
    const etag = store.apply(ref, entries, crypto.randomUUID())
    changed(ref, { entries, origin, etag })
    return etag
  }

  const migrate = async (ref: MemoryRef) => {
    const folder = spaceOf(ref.space).legacy(ref.id)
    commit(ref, await legacyEntries(ref, folder, Date.now()), 'import')
    await setAsideLegacy(folder)
  }

  const ready = (ref: MemoryRef) => {
    const key = keyOf(ref)
    const known = readying.get(key)
    if (known) return known
    const migrating = migrate(ref)
    readying.set(key, migrating)
    migrating.catch(() => readying.delete(key))
    return migrating
  }

  const guarded = <T>(ref: MemoryRef, task: () => Promise<T> | T) =>
    serial(keyOf(ref), async () => {
      await ready(ref)
      return task()
    })

  const rootOf = (ref: MemoryRef) => spaces.get(ref.space)?.root?.(ref.id)

  const locate = (ref: MemoryRef) => locator(rootOf(ref))

  const present = (ref: MemoryRef) => current(store.entries(ref), Date.now(), locate(ref))

  const docOf = async (ref: MemoryRef) => ({ text: documentText(await present(ref), Date.now()), etag: store.etag(ref) })

  const healthIn = async (ref: MemoryRef) => healthOf(await present(ref), Date.now())

  const listing = async (ref: MemoryRef) => {
    const entries = await present(ref)
    return { entries: ordered(entries.filter(live)), health: healthOf(entries, Date.now()), etag: store.etag(ref) }
  }

  const undo = (ref: MemoryRef, entry: string) => {
    const undone = store.undo(ref, entry, Date.now())
    if (!undone) throw new Error(`Nothing to undo for ${entry}`)
    changed(ref, { entries: undone.restored, origin: 'user', etag: undone.etag })
  }

  const act = async (ref: MemoryRef, entry: string, action: EntryAction, origin: Origin) => {
    if (action === 'undo') return undo(ref, entry)
    commit(ref, await acted({ entries: store.entries(ref), id: entry, action, now: Date.now(), locate: locate(ref) }), origin)
  }

  const tidyRef = async (ref: MemoryRef, now: number) => {
    const entries = store.entries(ref)
    const result = tidy(entries, now, await hashesOf(entries, locate(ref)))
    commit(ref, result.changed, 'tidy')
    return { ...result, consolidate: overBudget(store.entries(ref), now) }
  }

  const tidyAll = async (): Promise<Tidied | undefined> => {
    const now = Date.now()
    const purged = store.purge(purgeBefore(now), now)
    const refs = store.pending()
    if (!refs.length && !purged) return undefined
    const results = await Promise.all(refs.map(ref => serial(keyOf(ref), () => tidyRef(ref, now))))
    const sum = (count: (result: (typeof results)[number]) => number) => results.reduce((total, result) => total + count(result), 0)
    return {
      refs: refs.length,
      faded: sum(result => result.faded),
      staled: sum(result => result.staled),
      flagged: sum(result => result.flagged),
      purged,
      consolidate: refs.filter((_, index) => results[index]!.consolidate),
    }
  }

  const merge = (ref: MemoryRef, incoming: Entry[]) => {
    const here = new Map(store.entries(ref).map(entry => [entry.id, entry]))
    const purged = store.purged(ref)
    const versionHere = (id: string) => {
      const found = here.get(id)
      return found && versionOf(found)
    }
    commit(ref, incoming.filter(entry => !purged.has(entry.id) && newer(versionOf(entry), versionHere(entry.id))), 'sync')
  }

  const placed = (conversation: Conversation): Placed | undefined =>
    [...spaces.values()].flatMap(space => {
      const id = space.of(conversation)
      return id === undefined ? [] : [{ space, ref: { space: space.name, id } }]
    })[0]

  const layersOf = (ref: MemoryRef): Layer[] => [...layerSources].flatMap(source => source(ref)).filter(layer => spaces.has(layer.ref.space))

  const keepersOf = (ref: MemoryRef) => [...keeperSources].flatMap(source => source(ref))

  const keeps = (keeper: MemoryRef, ref: MemoryRef) => keepersOf(ref).some(found => sameRef(found, keeper))

  const roleOf = (reader: MemoryRef, ref: MemoryRef): ShelfRole => (keeps(reader, ref) ? 'keep' : 'read')

  const putEntry = (ref: MemoryRef, draft: EntryPut): Entry => {
    const now = Date.now()
    const entries = store.entries(ref)
    const topic = topicOf(draft.topic)
    const text = draft.text.trim()
    let next: Entry
    if (draft.id) {
      const before = entries.find(entry => entry.id === draft.id && live(entry))
      if (!before) throw new Error(`No entry ${draft.id} in memory`)
      next = touched({ ...before, kind: draft.kind, topic, text, source: 'user', verifiedAt: now, status: 'active', conflicts: null }, now)
    } else {
      next = {
        id: randomId(),
        kind: draft.kind,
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
    const saved = conflicts ? { ...next, conflicts } : next
    commit(ref, [saved], 'user')
    return saved
  }

  const authorityOf = (conversation: Conversation, ref: MemoryRef): Authority => {
    if (conversation.owner === 'thread') return 'own'
    const keepers = keepersOf(ref)
    const keeping = keepers.some(keeper => spaces.get(keeper.space)?.of(conversation) === keeper.id)
    return keepers.length && !keeping ? 'reviewed' : 'own'
  }

  const memory: Memory = {
    space(space) {
      if (spaces.has(space.name)) throw new Error(`The memory space ${space.name} is already taken`)
      spaces.set(space.name, space)
      return () => void spaces.delete(space.name)
    },
    layer(layers) {
      layerSources.add(layers)
      return () => void layerSources.delete(layers)
    },
    keepers(keepers) {
      keeperSources.add(keepers)
      return () => void keeperSources.delete(keepers)
    },
    of: conversation => placed(conversation)?.ref,
    read: ref => guarded(ref, () => docOf(ref)),
    write: (ref, { text, etag }) =>
      guarded(ref, () => {
        if (store.etag(ref) !== etag) throw new Error('Memory changed while you were editing, so this was not saved. Copy your text, then cancel and edit again to start from the latest.')
        commit(ref, revise({ entries: store.entries(ref), text, now: Date.now() }), 'user')
        return docOf(ref)
      }),
    list: ref => guarded(ref, () => listing(ref)),
    health: refs => Promise.all(refs.map(async ref => ({ ref, health: await guarded(ref, () => healthIn(ref)).catch(() => null) }))),
    act: (ref, entry, action) =>
      guarded(ref, async () => {
        await act(ref, entry, action, 'user')
        return listing(ref)
      }),
    put: (ref, entry) =>
      guarded(ref, async () => {
        const saved = putEntry(ref, entry)
        return { entry: saved, ...(await listing(ref)) }
      }),
    tidy: tidyAll,
    forget(ref) {
      readying.delete(keyOf(ref))
      store.forget(ref)
    },
    async versions(space) {
      const versionsOf = (id: string) => Object.fromEntries(store.entries({ space, id }).map(entry => [entry.id, versionOf(entry)]))
      return Object.fromEntries(store.owners(space).map(id => [id, versionsOf(id)]))
    },
    async entries(ref, ids) {
      const wanted = new Set(ids)
      return store.entries(ref).filter(entry => wanted.has(entry.id))
    },
    merge: (ref, incoming) => guarded(ref, () => merge(ref, incoming)),
  }

  const shelvesOf = async (ref: MemoryRef) => {
    const layers = layersOf(ref)
    await Promise.all(layers.map(layer => ready(layer.ref)))
    return layers
  }

  const brief = async (conversation: Conversation) => {
    const found = placed(conversation)
    if (!found) return undefined
    await ready(found.ref)
    const layers = await shelvesOf(found.ref)
    const refs = [found.ref, ...layers.map(layer => layer.ref)]
    briefs.set(conversation.id, new Map(refs.map(ref => [keyOf(ref), { ref, etag: store.etag(ref) }])))
    const shelves = await Promise.all(layers.map(async ({ ref, title }) => ({ title, entries: await present(ref), role: roleOf(found.ref, ref) })))
    return memorySection({ space: found.space, own: await present(found.ref), shelves, now: Date.now() })
  }

  const changedElsewhere = (conversation: Conversation) =>
    [...(briefs.get(conversation.id)?.values() ?? [])].some(({ ref, etag }) => store.etag(ref) !== etag)

  const witnessed = (conversation: Conversation, ref: MemoryRef, before: string, after: string) => {
    const seen = briefs.get(conversation.id)?.get(keyOf(ref))
    if (seen?.etag === before) seen.etag = after
  }

  const superseded = (conversation: Conversation) => {
    const own = memory.of(conversation)
    const refs = own ? [own, ...layersOf(own).map(layer => layer.ref)] : []
    return refs
      .flatMap(ref => supersededIn(store.entries(ref)))
      .toSorted((left, right) => right.now.updated - left.now.updated)
      .slice(0, MOST_SUPERSEDED)
  }

  const searchIn = (ref: MemoryRef, query: string): Found[] => {
    const layers = layersOf(ref)
    const own = store.search(ref, query).map(entry => ({ entry }))
    return [...own, ...layers.flatMap(layer => store.search(layer.ref, query).map(entry => ({ entry, from: layer.title })))]
  }

  const liveEntry = (ref: MemoryRef, id: string) => store.entries(ref).find(entry => entry.id === id && live(entry))

  const keptHolding = (keeper: MemoryRef, id: string) =>
    layersOf(keeper)
      .map(layer => layer.ref)
      .find(ref => keeps(keeper, ref) && liveEntry(ref, id))

  const remembering = (conversation: Conversation, ref: MemoryRef, { turn }: Pick<ToolContext, 'turn'>): Remembering => {
    const task = `${conversation.id}/${turn}`
    const authority = authorityOf(conversation, ref)
    const witnessedWrite = async <T>(write: () => Promise<T> | T) => {
      const before = store.etag(ref)
      const result = await write()
      witnessed(conversation, ref, before, store.etag(ref))
      return result
    }
    const dropOwn = (id: string) => {
      const entry = liveEntry(ref, id)
      if (authority === 'reviewed' && entry && settled(entry)) throw new Error('Whoever looks after this memory confirms its entries, so you can drop only candidates here.')
      return act(ref, id, 'drop', 'agent')
    }
    const actOnKept = (id: string, action: EntryAction) => {
      const kept = keptHolding(ref, id)
      if (!kept) throw new Error(`No entry ${id} in a memory you look after`)
      return guarded(kept, () => act(kept, id, action, 'agent'))
    }
    return {
      save: (draft: Draft, file: string | undefined) =>
        guarded(ref, () =>
          witnessedWrite(async () => {
            const trigger = file === undefined ? undefined : await triggerAt(rootOf(ref), file)
            const saved = save({ entries: store.entries(ref), draft, trigger, task, now: Date.now(), authority })
            commit(ref, saved.changed, 'agent')
            return saved
          }),
        ),
      drop: id => (liveEntry(ref, id) || !keptHolding(ref, id) ? guarded(ref, () => witnessedWrite(() => dropOwn(id))) : actOnKept(id, 'drop')),
      keep: id => actOnKept(id, 'keep'),
      search: query => guarded(ref, () => searchIn(ref, query)),
    }
  }

  return {
    memory,
    brief,
    changedElsewhere,
    forgetBrief: (conversation: string) => void briefs.delete(conversation),
    superseded,
    remembering,
    doc: docOf,
    spaces: () => [...spaces.values()],
  }
}

export { createMemory }
