import { agentChangeWire, agentRemoveWire, agentsChangeWire, helloAgents, type AgentRole, type AgentSummary } from '@sand/agents/contract'
import { type Wire, wireHello } from '@sand/devices-contract'
import {
  memoryChangeWire,
  memoryDrop,
  memoryKeep,
  memoryList,
  memorySave,
  type MemoryEntries,
  type MemorySaveInput,
} from '@sand/memory/contract'
import { sig, type Sig } from '@sand/reactive'
import type { Context } from 'drydock'

interface StoreContext extends Context {
  wire: Wire
}

type MemoryDraft = Omit<MemorySaveInput, 'agentId'>

const agentMemories = (ctx: StoreContext) => {
  const listed = new Map<string, Sig<MemoryEntries | undefined>>()
  const knownRoles = sig(new Map<string, AgentRole>())

  const syncRoles = (list: AgentSummary[]) => {
    const next = new Map<string, AgentRole>()
    for (const agent of list) next.set(agent.id, agent.role)
    knownRoles.set(next)
  }

  const syncFromHello = () => {
    const found = ctx.wire.hello(helloAgents)
    if (found) syncRoles(found)
    for (const agentId of listed.keys()) loadEntries(agentId)
  }

  const keepEntries = <T extends MemoryEntries>(agentId: string, found: T) => {
    listed.get(agentId)?.set(found)
    return found
  }

  const loadEntries = (agentId: string) => {
    if (!ctx.wire.ready()) return
    void ctx.wire.call(memoryList, { agentId }).then(
      found => keepEntries(agentId, found),
      error => ctx.report(error),
    )
  }

  const slot = (agentId: string) => {
    const found = listed.get(agentId)
    if (found) return found
    const fresh = sig<MemoryEntries | undefined>(undefined)
    listed.set(agentId, fresh)
    loadEntries(agentId)
    return fresh
  }

  syncFromHello()
  ctx.on(wireHello, syncFromHello)
  ctx.effect(() => ctx.wire.on(agentsChangeWire, syncRoles))
  ctx.effect(() =>
    ctx.wire.on(agentChangeWire, agent => {
      knownRoles.update(current => {
        if (current.get(agent.id) === agent.role) return current
        return new Map(current).set(agent.id, agent.role)
      })
    }),
  )
  ctx.effect(() =>
    ctx.wire.on(agentRemoveWire, agentId => {
      knownRoles.update(current => {
        if (!current.has(agentId)) return current
        const next = new Map(current)
        next.delete(agentId)
        return next
      })
    }),
  )
  ctx.effect(() =>
    ctx.wire.on(memoryChangeWire, change => {
      const target = listed.get(change.agentId)
      if (!target) return
      target.set({
        agentId: change.agentId,
        entries: change.entries,
        health: change.health,
        etag: change.etag,
      })
    }),
  )

  return {
    role: (agentId: string) => knownRoles.get().get(agentId),
    entries: (agentId: string) => slot(agentId).get(),
    save: (agentId: string, draft: MemoryDraft) =>
      ctx.wire.call(memorySave, { agentId, ...draft }).then(found => keepEntries(agentId, found)),
    keep: (agentId: string, entryId: string) =>
      ctx.wire.call(memoryKeep, { agentId, entryId }).then(found => keepEntries(agentId, found)),
    drop: (agentId: string, entryId: string) =>
      ctx.wire.call(memoryDrop, { agentId, entryId }).then(found => keepEntries(agentId, found)),
  }
}

type Memories = ReturnType<typeof agentMemories>

export { agentMemories, type Memories, type MemoryDraft }
