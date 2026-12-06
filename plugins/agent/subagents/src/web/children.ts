import {
  agentChange,
  agentRemove,
  agents,
  childRoles,
  isChildRole,
  type AgentChildSummary,
  type AgentRole,
  type AgentSummary,
} from '@sand/agents/contract'
import { pulse } from '@sand/reactive'
import { threads, threadsChange, type Thread } from '@sand/web-client/contract'
import type { Context } from 'drydock'

interface ChildState {
  id: string
  name: string
  role?: AgentRole
  running: boolean
  failed: boolean
  cancelled: boolean
}

function fromThread(thread: Thread): ChildState {
  return {
    id: thread.id,
    name: thread.info.title,
    running: thread.running,
    failed: !thread.running && Boolean(thread.ended?.error),
    cancelled: !thread.running && thread.ended?.stopReason === 'interrupted',
  }
}

function fromAgent(agent: AgentSummary | AgentChildSummary): ChildState {
  return {
    id: agent.id,
    name: agent.name,
    role: agent.role,
    running: agent.status === 'working' || agent.status === 'waiting',
    failed: agent.status === 'failed',
    cancelled: false,
  }
}

function agentChildren(ctx: Context, parent: string): AgentChildSummary[] {
  const store = ctx.get(agents)
  if (!store) return []
  return childRoles.flatMap(role => store.children(parent, role)).filter(child => isChildRole(child.role))
}

function childWatch(ctx: Context) {
  const changes = pulse(ctx, [threadsChange, agentChange, agentRemove], [threads, agents])

  return {
    childrenOf(parent: string): ChildState[] {
      changes.version.get()
      const unified = agentChildren(ctx, parent)
      if (unified.length > 0) return unified.map(fromAgent)
      return ctx.get(threads)?.children(parent).map(fromThread) ?? []
    },
    byCall(parent: string, callId: string): ChildState | undefined {
      changes.version.get()
      const thread = ctx.get(threads)?.children(parent).find(chat => chat.info.origin === callId)
      if (thread) return fromThread(thread)
      const child = agentChildren(ctx, parent).find(entry => entry.id === callId)
      return child && fromAgent(child)
    },
    byId(parent: string, id: string): ChildState | undefined {
      changes.version.get()
      const thread = ctx.get(threads)?.get(id)
      if (thread) return fromThread(thread)
      const found = ctx.get(agents)?.get(id)
      if (found) return fromAgent(found)
      const child = agentChildren(ctx, parent).find(entry => entry.id === id)
      return child && fromAgent(child)
    },
  }
}

type ChildWatch = ReturnType<typeof childWatch>

export { childWatch, type ChildState, type ChildWatch }
