import {
  agentChildren,
  agentCreate,
  agentDelete,
  agentStop,
  type AgentChildSummary,
  type AgentCreateInput,
} from '@sand/agents/contract'
import { wireHello, type Wire } from '@sand/devices-contract'
import { agentsChange, type ClientAgents } from '@sand/web-client/contract'
import { sig, type Sig } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'

interface StoreContext extends Context {
  wire: Wire
  agents: ClientAgents
}

const agentsStore = (ctx: StoreContext) => {
  const childrenByParent = new Map<string, Sig<AgentChildSummary[] | undefined>>()
  const rosterVersion = sig(0)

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

  ctx.on(wireHello, refreshAll)
  ctx.on(agentsChange, () => {
    rosterVersion.update(count => count + 1)
    refreshAll()
  })

  return {
    role(agentId: string) {
      rosterVersion.get()
      return ctx.agents.get(agentId)?.role
    },
    childCount(parentId: string) {
      rosterVersion.get()
      const rosterCount = ctx.agents.get(parentId)?.childCount ?? 0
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
