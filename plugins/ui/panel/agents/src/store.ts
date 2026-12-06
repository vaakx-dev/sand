import {
  agentChangeWire,
  agentChildren,
  agentCreate,
  agentDelete,
  agentRemoveWire,
  agentsChangeWire,
  agentStop,
  helloAgents,
  isChildRole,
  type AgentChildSummary,
  type AgentCreateInput,
  type AgentSummary,
} from '@sand/agents/contract'
import { wireHello, type Wire } from '@sand/devices-contract'
import { threadsChange, type Threads, type Turns } from '@sand/web-client/contract'
import { sig, type Sig } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'
import { mergeChildren } from './model'

interface StoreContext extends Context {
  wire: Wire
  threads: Threads
  turns: Turns
}

const agentsStore = (ctx: StoreContext) => {
  const childrenByParent = new Map<string, Sig<AgentChildSummary[] | undefined>>()
  const knownAgents = sig(new Map<string, AgentSummary>())
  const threadsVersion = sig(0)

  const syncAgents = (list: AgentSummary[]) => {
    const next = new Map<string, AgentSummary>()
    for (const agent of list) next.set(agent.id, agent)
    knownAgents.set(next)
  }

  const updateAgent = (agent: AgentSummary) => {
    knownAgents.update(current => {
      const next = new Map(current)
      next.set(agent.id, agent)
      return next
    })
  }

  const dropAgent = (agentId: string) => {
    knownAgents.update(current => {
      if (!current.has(agentId)) return current
      const next = new Map(current)
      next.delete(agentId)
      return next
    })
  }

  const loadChildren = (parentId: string) => {
    if (!ctx.wire.ready()) return
    void ctx.wire.call(agentChildren, { agentId: parentId }).then(
      found => childrenByParent.get(parentId)?.set(found),
      error => ctx.report(error),
    )
  }

  const childrenSlot = (parentId: string) => {
    const found = childrenByParent.get(parentId)
    if (found) return found
    const fresh = sig<AgentChildSummary[] | undefined>(undefined)
    childrenByParent.set(parentId, fresh)
    loadChildren(parentId)
    return fresh
  }

  const refreshAll = () => {
    for (const parentId of childrenByParent.keys()) loadChildren(parentId)
  }

  const syncFromHello = () => {
    const found = ctx.wire.hello(helloAgents)
    if (found) syncAgents(found)
    refreshAll()
  }

  syncFromHello()
  ctx.on(wireHello, syncFromHello)
  ctx.on(threadsChange, () => threadsVersion.update(version => version + 1))

  ctx.effect(() =>
    ctx.wire.on(agentsChangeWire, list => {
      syncAgents(list)
      refreshAll()
    }),
  )

  ctx.effect(() =>
    ctx.wire.on(agentChangeWire, agent => {
      updateAgent(agent)
      if (childrenByParent.has(agent.id)) loadChildren(agent.id)
      if (agent.parent && childrenByParent.has(agent.parent)) loadChildren(agent.parent)
    }),
  )

  ctx.effect(() =>
    ctx.wire.on(agentRemoveWire, agentId => {
      dropAgent(agentId)
      refreshAll()
    }),
  )

  const isUnifiedAgent = (parentId: string, agentId: string) =>
    knownAgents.get().has(agentId) || Boolean(childrenByParent.get(parentId)?.get()?.some(child => child.id === agentId))

  const unifiedChildIds = (parentId: string, roster: Map<string, AgentSummary>) => {
    const ids = new Set<string>()
    for (const agent of roster.values()) {
      if (agent.parent === parentId && isChildRole(agent.role)) ids.add(agent.id)
    }
    const loaded = childrenByParent.get(parentId)?.get()
    if (loaded) {
      for (const child of loaded) ids.add(child.id)
    }
    return ids
  }

  return {
    childCount(parentId: string) {
      threadsVersion.get()
      const roster = knownAgents.get()
      const unifiedCount = roster.get(parentId)?.childCount ?? 0
      const knownIds = unifiedChildIds(parentId, roster)
      const threadOnly = ctx.threads.children(parentId).filter(thread => !knownIds.has(thread.id)).length
      return Math.max(unifiedCount, knownIds.size) + threadOnly
    },
    children(parentId: string) {
      threadsVersion.get()
      const unified = childrenSlot(parentId).get()
      const threadChildren = ctx.threads.children(parentId)
      if (unified === undefined && !threadChildren.length) return undefined
      return mergeChildren(parentId, unified ?? [], threadChildren)
    },
    async create(parentId: string, input: Omit<AgentCreateInput, 'role' | 'parent'>) {
      const created = await ctx.wire.call(agentCreate, { ...input, role: 'internal', parent: parentId })
      loadChildren(parentId)
      return created
    },
    async remove(parentId: string, agentId: string) {
      if (!isUnifiedAgent(parentId, agentId)) {
        await ctx.threads.remove(agentId)
        return true
      }
      const removed = await ctx.wire.call(agentDelete, { agentId })
      loadChildren(parentId)
      return removed
    },
    async stop(parentId: string, agentId: string) {
      if (!isUnifiedAgent(parentId, agentId)) {
        await ctx.turns.stop(agentId)
        return true
      }
      const stopped = await ctx.wire.call(agentStop, { agentId })
      loadChildren(parentId)
      return stopped
    },
  }
}

type AgentsStore = ReturnType<typeof agentsStore>

export { agentsStore, type AgentsStore }
