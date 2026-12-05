import type { ConversationRef } from '@sand/engine/contract'
import type { Hierarchy, Orchestrator } from '@sand/orchestrator/contract'
import type { ProjectAgents } from './contract'

function projectHierarchy(agents: ProjectAgents): Hierarchy {
  return {
    parentOf(ref: ConversationRef) {
      if (ref.owner !== 'project') return undefined
      const parentId = agents.get(ref.id)?.parentId
      return parentId ? { owner: 'project', id: parentId } : undefined
    },
    hasChildren(ref: ConversationRef) {
      if (ref.owner !== 'project') return false
      const agent = agents.get(ref.id)
      return agent?.role === 'lead' && agents.teamsOf(agent.projectId).length > 0
    },
    actingOf(ref: ConversationRef) {
      if (ref.owner !== 'project') return undefined
      return agents.get(ref.id) ? ref : undefined
    },
  }
}

function registerHierarchy(orchestrator: Orchestrator, agents: ProjectAgents) {
  return orchestrator.hierarchy(projectHierarchy(agents))
}

export { projectHierarchy, registerHierarchy }
