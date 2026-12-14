import type { Agents } from '@sand/agents/contract'
import type { Sessions } from '@sand/chats/contract'
import type { Orchestrator } from '@sand/orchestrator/contract'

interface Responsible {
  bot?: string
  threads: string[]
}

interface Finders {
  agents(): Agents | undefined
  sessions(): Sessions | undefined
  orchestrator(): Orchestrator | undefined
}

function isOwnerRole(agents: Agents | undefined, id: string) {
  return agents?.get(id)?.role === 'bot'
}

function parentOf(finders: Finders, id: string): string | undefined {
  const agentParent = finders.agents()?.get(id)?.parent
  if (agentParent) return agentParent
  const session = finders.sessions()?.open(id)
  if (session?.kind === 'agent' && session.parent) return session.parent
  return finders.orchestrator()?.starterOf(id)?.id
}

function responsibleFor(finders: Finders) {
  return (id: string): Responsible => {
    const threads: string[] = []
    let at: string | undefined = id
    while (at && !isOwnerRole(finders.agents(), at) && !threads.includes(at)) {
      threads.push(at)
      at = parentOf(finders, at)
    }
    if (!at || !isOwnerRole(finders.agents(), at)) return { threads }
    return { bot: at, threads }
  }
}

export { responsibleFor, type Finders, type Responsible }
