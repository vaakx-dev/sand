import {
  agentChangeWire,
  agentRemoveWire,
  agentsChangeWire,
  helloAgents,
  type AgentRole,
  type AgentSummary,
  type ChildAgentRole,
} from '@sand/agents/contract'
import { wireHello, type Wire } from '@sand/devices-contract'
import { joinDisposers } from '@sand/util'
import { batch, sig, type Sig } from '@sand/reactive'
import type { Context } from 'drydock'
import { agentsChange, type ClientAgents } from '../contract'

function byCreated(first: AgentSummary, second: AgentSummary) {
  return first.created - second.created
}

function createAgents(ctx: Context, wire: Wire) {
  const byId = new Map<string, AgentSummary>()
  const version = sig(0)
  const ready = sig(false)
  const roles = sig(0)
  const keys = new Map<string, Sig<number>>()

  function update(id: string, agent?: AgentSummary) {
    const old = byId.get(id)
    if (old === agent) return
    if (agent) byId.set(id, agent)
    else byId.delete(id)
    if (old?.role !== agent?.role) roles.update(count => count + 1)
    keys.get(id)?.update(count => count + 1)
  }

  function notify() {
    version.update(count => count + 1)
    ctx.emit(agentsChange)
  }

  function replace(list: AgentSummary[]) {
    const ids = new Set(list.map(agent => agent.id))
    batch(() => {
      for (const id of byId.keys()) if (!ids.has(id)) update(id)
      for (const agent of list) {
        const old = byId.get(agent.id)
        if (!old || JSON.stringify(old) !== JSON.stringify(agent)) update(agent.id, agent)
      }
      ready.set(true)
      notify()
    })
  }

  function keep(agent: AgentSummary) {
    batch(() => {
      update(agent.id, agent)
      ready.set(true)
      notify()
    })
    return agent
  }

  function drop(id: string) {
    if (!byId.has(id)) return
    batch(() => {
      update(id)
      notify()
    })
  }

  function restore(saved: AgentSummary[] | undefined) {
    if (!saved || ready.get()) return
    replace(saved)
  }

  function greeted() {
    replace(wire.hello(helloAgents) ?? [])
  }

  if (wire.ready()) {
    for (const agent of wire.hello(helloAgents) ?? []) byId.set(agent.id, agent)
    ready.set(true)
  }

  ctx.on(wireHello, greeted)
  ctx.effect(() =>
    joinDisposers(
      wire.on(agentsChangeWire, replace),
      wire.on(agentChangeWire, keep),
      wire.on(agentRemoveWire, drop),
    ),
  )

  function all() {
    version.get()
    return [...byId.values()].sort(byCreated)
  }

  const service: ClientAgents = {
    loaded() {
      return ready.get()
    },
    list: all,
    get(id: string) {
      let key = keys.get(id)
      if (!key) {
        key = sig(0)
        keys.set(id, key)
      }
      key.get()
      return byId.get(id)
    },
    children(parentId: string, role?: ChildAgentRole) {
      return all().filter(agent => agent.parent === parentId && (!role || agent.role === role))
    },
    byRole(role: AgentRole) {
      return all().filter(agent => agent.role === role)
    },
    roleOf(id: string) {
      roles.get()
      return byId.get(id)?.role
    },
    keep,
    drop,
  }

  return {
    service,
    restore,
    kept: () => (ready.get() ? [...byId.values()] : undefined),
  }
}

export { createAgents }
