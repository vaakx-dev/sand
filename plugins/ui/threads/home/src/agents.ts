import type { ThreadOwners } from '@sand/chat/contract'
import type { Thread } from '@sand/web-client/contract'

type StartedBy = (owner: string) => Thread[]

const newestFirst = (a: Thread, b: Thread) => b.info.created - a.info.created

const startedAgents = (threads: Thread[], owners: ThreadOwners | undefined): StartedBy => {
  const starterOf = (agent: Thread) => agent.info.parent ?? owners?.owner(agent.id)?.id
  const agents = threads.filter(thread => thread.info.kind === 'agent').toSorted(newestFirst)
  const byStarter = Map.groupBy(agents, starterOf)
  return owner => byStarter.get(owner) ?? []
}

export { startedAgents, type StartedBy }
