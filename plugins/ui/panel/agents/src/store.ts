import {
  agentChangeWire,
  agentChildren,
  agentCreate,
  agentDelete,
  agentRemoveWire,
  agentsChangeWire,
  agentStop,
  helloAgents,
  type AgentChildSummary,
  type AgentCreateInput,
  type AgentSummary,
} from '@sand/agents/contract'
import { wireHello, type Wire } from '@sand/devices-contract'
import { sig, type Sig } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'

interface StoreContext extends Context {
  wire: Wire
}

const agentsStore = (ctx: StoreContext) => {
  const childrenByParent = new Map<string, Sig<AgentChildSummary[] | undefined>>()
  const knownAgents = sig(new Map<string, AgentSummary>())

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

  return {
    childCount(parentId: string) {
      const rosterCount = knownAgents.get().get(parentId)?.childCount ?? 0
      const loadedCount = childrenByParent.get(parentId)?.get()?.length ?? 0
      return Math.max(rosterCount, loadedCount)
    },
    children(parentId: string) {
      return childrenSlot(parentId).get()
    },
    async create(parentId: string, input: Omit<AgentCreateInput, 'role' | 'parent'>) {
      const created = await ctx.wire.call(agentCreate, { ...input, role: 'internal', parent: parentId })
      loadChildren(parentId)
      return created
    },
    async remove(parentId: string, agentId: string) {
      const removed = await ctx.wire.call(agentDelete, { agentId })
      loadChildren(parentId)
      return removed
    },
    async stop(parentId: string, agentId: string) {
      const stopped = await ctx.wire.call(agentStop, { agentId })
      loadChildren(parentId)
      return stopped
    },
  }
}

type AgentsStore = ReturnType<typeof agentsStore>

export { agentsStore, type AgentsStore }
