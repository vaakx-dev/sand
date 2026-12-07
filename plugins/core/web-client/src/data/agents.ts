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
import { sig } from '@vaakx-dev/vrui'
import type { Context } from 'drydock'
import { agentsChange, type ClientAgents } from '../contract'

function byCreated(first: AgentSummary, second: AgentSummary) {
  return first.created - second.created
}

function createAgents(ctx: Context, wire: Wire) {
  const byId = new Map<string, AgentSummary>()
  const version = sig(0)
  let ready = false

  function notify() {
    version.update(count => count + 1)
    ctx.emit(agentsChange)
  }

  function replace(list: AgentSummary[]) {
    byId.clear()
    for (const agent of list) byId.set(agent.id, agent)
    ready = true
    notify()
  }

  function keep(agent: AgentSummary) {
    byId.set(agent.id, agent)
    ready = true
    notify()
    return agent
  }

  function drop(id: string) {
    if (!byId.delete(id)) return
    notify()
  }

  function restore(saved: AgentSummary[] | undefined) {
    if (!saved || ready) return
    replace(saved)
  }

  function greeted() {
    replace(wire.hello(helloAgents) ?? [])
  }

  if (wire.ready()) {
    for (const agent of wire.hello(helloAgents) ?? []) byId.set(agent.id, agent)
    ready = true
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
      version.get()
      return ready
    },
    list: all,
    get(id: string) {
      version.get()
      return byId.get(id)
    },
    children(parentId: string, role?: ChildAgentRole) {
      return all().filter(agent => agent.parent === parentId && (!role || agent.role === role))
    },
    byRole(role: AgentRole) {
      return all().filter(agent => agent.role === role)
    },
    roleOf(id: string) {
      version.get()
      return byId.get(id)?.role
    },
    keep,
    drop,
  }

  return {
    service,
    restore,
    kept: () => (ready ? [...byId.values()].sort(byCreated) : undefined),
  }
}

export { createAgents }
