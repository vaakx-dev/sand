import { type Wire, wireHello } from '@sand/devices-contract'
import {
  type EntryAction,
  type EntryPut,
  type Health,
  memoryAct,
  memoryChangeWire,
  memoryHealth,
  memoryList,
  memoryPut,
  type MemoryEntries,
  type MemoryRef,
} from '@sand/memory/contract'
import { projectMemorySpace } from '@sand/project-memory/contract'
import { collectScope, onTimeout, sig, type Sig } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'

interface StoreContext extends Context {
  wire: Wire
}

const refOf = (project: string): MemoryRef => ({ space: projectMemorySpace, id: project })

const toCheckOf = (health: Health | null | undefined) => (health ? health.stale + health.conflicts : 0)

const slots = <T>(load: (project: string) => void) => {
  const known = new Map<string, Sig<T | undefined>>()
  return {
    known,
    slot(project: string) {
      const found = known.get(project)
      if (found) return found
      const fresh = sig<T | undefined>(undefined)
      known.set(project, fresh)
      load(project)
      return fresh
    },
  }
}

const projectMemories = (ctx: StoreContext) => {
  let asked: string[] = []

  const keepHealth = (project: string, found: Health | null) => healths.known.get(project)?.set(found)
  const keepEntries = <T extends MemoryEntries>(project: string, found: T) => {
    listed.known.get(project)?.set(found)
    keepHealth(project, found.health)
    return found
  }

  const flushHealth = () => {
    const projects = asked
    asked = []
    void ctx.wire.call(memoryHealth, { refs: projects.map(refOf) }).then(
      found => found.forEach(({ ref, health }) => keepHealth(ref.id, health)),
      error => ctx.report(error),
    )
  }

  const askHealth = (project: string) => {
    if (!ctx.wire.ready()) return
    asked.push(project)
    if (asked.length === 1) collectScope(() => onTimeout(flushHealth))
  }

  const loadEntries = (project: string) => {
    if (!ctx.wire.ready()) return
    void ctx.wire.call(memoryList, refOf(project)).then(
      found => keepEntries(project, found),
      error => ctx.report(error),
    )
  }

  const healths = slots<Health | null>(askHealth)
  const listed = slots<MemoryEntries>(loadEntries)

  const reload = (project: string) => (listed.known.has(project) ? loadEntries(project) : healths.known.has(project) && askHealth(project))

  ctx.on(wireHello, () => new Set([...healths.known.keys(), ...listed.known.keys()]).forEach(reload))
  ctx.effect(() => ctx.wire.on(memoryChangeWire, ([ref]) => ref.space === projectMemorySpace && reload(ref.id)))

  return {
    entries: (project: string) => listed.slot(project).get(),
    health: (project: string) => healths.slot(project).get(),
    act: (project: string, entry: string, action: EntryAction) =>
      ctx.wire.call(memoryAct, { ...refOf(project), entry, action }).then(found => keepEntries(project, found)),
    put: (project: string, entry: EntryPut) =>
      ctx.wire.call(memoryPut, { ref: refOf(project), ...entry }).then(found => keepEntries(project, found)),
  }
}

type Memories = ReturnType<typeof projectMemories>

export { type Memories, projectMemories, toCheckOf }
