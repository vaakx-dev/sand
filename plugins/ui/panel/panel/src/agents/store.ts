import {
  agentChangeWire,
  agentChildren,
  agentDelete,
  agentRemoveWire,
  agentStop,
  type AgentChildSummary,
} from '@sand/agents/contract'
import { wireHello, type Wire } from '@sand/devices-contract'
import type { ClientAgents } from '@sand/web-client/contract'
import { joinDisposers } from '@sand/util'
import type { Context } from 'drydock'

interface StoreContext extends Context {
  wire: Wire
  agents: ClientAgents
}

interface Children {
  items: AgentChildSummary[]
  more: boolean
}

const REFRESH_MS = 250

function childrenOf(ctx: StoreContext, parentId: string) {
  const listeners = new Set<() => void>()
  let listed = new Map<string, AgentChildSummary>()
  let value: Children | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let fetching = false
  let dirty = false
  let revision = 0

  function publish() {
    value = { items: [...listed.values()], more: listed.size < (ctx.agents.get(parentId)?.childCount ?? 0) }
    for (const listener of listeners) listener()
  }

  function refresh() {
    if (fetching) {
      dirty = true
      return
    }
    timer ??= setTimeout(() => {
      timer = undefined
      if (fetching) dirty = true
      else void load()
    }, REFRESH_MS)
  }

  async function load(cursor?: string) {
    if (fetching || !ctx.wire.ready()) return
    fetching = true
    const started = revision
    try {
      const page = await ctx.wire.call(agentChildren, { agentId: parentId, cursor })
      if (!listeners.size || revision !== started) return
      if (!cursor) {
        const previous = listed
        listed = new Map(page.map(child => [child.id, child]))
        for (const [id, child] of previous) {
          if (listed.size >= previous.size) break
          if (!listed.has(id)) listed.set(id, child)
        }
      } else {
        for (const child of page) listed.set(child.id, child)
      }
      publish()
    } catch (error) {
      if (listeners.size) ctx.report(error)
    } finally {
      fetching = false
      if (listeners.size && dirty) refresh()
      dirty = false
    }
  }

  function remove(id: string) {
    if (!listed.delete(id)) return
    revision++
    publish()
    refresh()
  }

  const stop = joinDisposers(
    ctx.on(wireHello, () => {
      revision++
      listed.clear()
      refresh()
    }),
    ctx.wire.on(agentChangeWire, agent => {
      if (agent.parent !== parentId || agent.role !== 'sub') return remove(agent.id)
      const old = listed.get(agent.id)
      if (fetching || !old || old.status !== agent.status || agent.activeDescendants || old.activeDescendants) return refresh()
      listed.set(agent.id, { ...agent, role: agent.role, parent: parentId, finishedAt: old.finishedAt })
      publish()
    }),
    ctx.wire.on(agentRemoveWire, remove),
  )
  return {
    listeners,
    read: () => value,
    load,
    dispose() {
      clearTimeout(timer)
      stop()
    },
  }
}

function agentsStore(ctx: StoreContext) {
  const open = new Map<string, ReturnType<typeof childrenOf>>()
  return {
    childCount: (parentId: string) => ctx.agents.get(parentId)?.childCount ?? 0,
    watch(parentId: string, listener: () => void) {
      let slot = open.get(parentId)
      if (!slot) {
        slot = childrenOf(ctx, parentId)
        open.set(parentId, slot)
        void slot.load()
      }
      slot.listeners.add(listener)
      return () => {
        slot.listeners.delete(listener)
        if (slot.listeners.size) return
        open.delete(parentId)
        slot.dispose()
      }
    },
    children: (parentId: string) => open.get(parentId)?.read(),
    more(parentId: string) {
      const slot = open.get(parentId)
      const page = slot?.read()
      if (page?.more) void slot?.load(page.items.at(-1)?.id)
    },
    remove: (agentId: string) => ctx.wire.call(agentDelete, { agentId }),
    stop: (agentId: string) => ctx.wire.call(agentStop, { agentId }),
  }
}

type AgentsStore = ReturnType<typeof agentsStore>

export { agentsStore, type AgentsStore }
