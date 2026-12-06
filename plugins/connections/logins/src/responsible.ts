import type { Agents } from '@sand/agents/contract'
import type { Sessions } from '@sand/chats/contract'
import type { ConversationRef } from '@sand/engine/contract'
import type { Orchestrator } from '@sand/orchestrator/contract'

interface Responsible {
  bot?: string
  lead?: string
  threads: string[]
}

interface Finders {
  agents(): Agents | undefined
  sessions(): Sessions | undefined
  orchestrator(): Orchestrator | undefined
}

function isOwnerRole(agents: Agents | undefined, at: ConversationRef) {
  if (at.owner === 'bot' || at.owner === 'project') return true
  const role = agents?.get(at.id)?.role
  return role === 'bot' || role === 'project'
}

function parentOf(finders: Finders, at: ConversationRef): ConversationRef | undefined {
  const agentParent = finders.agents()?.get(at.id)?.parent
  const session = finders.sessions()?.open(at.id)
  const parentId = agentParent ?? (session?.kind === 'agent' ? session.parent : undefined)
  if (parentId) {
    const parentSession = finders.sessions()?.open(parentId)
    return { owner: parentSession?.owner ?? 'thread', id: parentId }
  }
  return finders.orchestrator()?.starterOf(at.id)
}

function responsibleFor(finders: Finders) {
  return (conversation: ConversationRef): Responsible => {
    const threads: string[] = []
    let at: ConversationRef | undefined = conversation
    while (at && !isOwnerRole(finders.agents(), at) && !threads.includes(at.id)) {
      threads.push(at.id)
      at = parentOf(finders, at)
    }
    if (!at || !isOwnerRole(finders.agents(), at)) return { threads }
    const lead = finders.orchestrator()?.parentOf(at)?.id ?? finders.agents()?.get(at.id)?.parent
    return { bot: at.id, ...(lead && { lead }), threads }
  }
}

export { responsibleFor, type Finders, type Responsible }
