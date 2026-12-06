import type { AgentUpdatePatch } from '@sand/agents/contract'
import type { ThreadView } from '@sand/chat/contract'
import type { Toasts } from '@sand/toasts/contract'
import type { Thread } from '@sand/web-client/contract'
import type { Derive } from '@vaakx-dev/vrui'
import type { BotsContext } from './context'
import type { BotStore } from './store'

type CreateRole = 'bot' | 'project' | 'internal'

interface CreateOptions {
  role?: CreateRole
  parent?: string
  group?: string
}

interface Parts {
  ctx: BotsContext
  store: BotStore
  toasts: Toasts
  advanced: Derive<boolean>
  remembering: Derive<boolean>
  threadView: Derive<ThreadView | undefined>
  chat(agentId: string): Thread | undefined
  open(agentId: string): void
  profile(agentId: string): void
  create(options?: CreateOptions): void
}

function saveAgent(parts: Parts, agentId: string) {
  return (patch: AgentUpdatePatch) => void parts.toasts.attempt('Couldn’t save changes', () => parts.store.update(agentId, patch))
}

export { saveAgent, type CreateOptions, type CreateRole, type Parts }
