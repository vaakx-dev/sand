import type { AgentRole, AgentSummary } from '@sand/agents/contract'
import { pulse } from '@sand/reactive'
import { threads, threadsChange } from '@sand/web-client/contract'
import type { Context } from 'drydock'
import type { BotStore } from '../store'

interface ChildState {
  id: string
  name: string
  role?: AgentRole
  running: boolean
  failed: boolean
}

function fromAgent(agent: AgentSummary): ChildState {
  return {
    id: agent.id,
    name: agent.name,
    role: agent.role,
    running: agent.status === 'working' || agent.status === 'waiting',
    failed: agent.status === 'failed',
  }
}

function childWatch(ctx: Context, store: BotStore) {
  const changes = pulse(ctx, [threadsChange], [threads])

  const findById = (id: string): ChildState | undefined => {
    const found = store.find(id)
    return found && fromAgent(found)
  }

  return {
    byCall(parent: string, callId: string): ChildState | undefined {
      changes.version.get()
      const thread = ctx.get(threads)?.children(parent).find(chat => chat.info.origin === callId)
      if (thread) return findById(thread.id)
      return findById(callId)
    },
    byId(_parent: string, id: string): ChildState | undefined {
      return findById(id)
    },
  }
}

type ChildWatch = ReturnType<typeof childWatch>

export { childWatch, type ChildState, type ChildWatch }
