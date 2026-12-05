import type { Actor } from '@sand/host-hub/contract'
import type { Orchestrator, Outgoing } from '@sand/orchestrator/contract'
import type { ProjectAgent, ProjectAgents } from './contract'

function messageProblem(from: ProjectAgent, to: ProjectAgent): string | undefined {
  if (from.id === to.id) return undefined
  if (from.projectId !== to.projectId) return 'Project agents cannot message agents in another project.'
  if (from.parentId === to.id || to.parentId === from.id) return undefined
  return 'Team Leads cannot message each other directly; coordinate through the Project Lead.'
}

function createReach(agents: ProjectAgents, orchestrator: () => Orchestrator | undefined) {
  const actingAgent = (actor: Actor): ProjectAgent | undefined => {
    if (actor.owner === 'project') return agents.get(actor.id)
    if (actor.owner !== 'thread') return undefined
    const acting = orchestrator()?.actingOf(actor)
    return acting?.owner === 'project' ? agents.get(acting.id) : undefined
  }

  const workerOwner = (threadId: string): ProjectAgent | undefined => {
    const acting = orchestrator()?.actingOf({ owner: 'thread', id: threadId })
    return acting?.owner === 'project' ? agents.get(acting.id) : undefined
  }

  const startRefusal = (from: Actor): string | undefined => {
    const sender = actingAgent(from)
    if (!sender) return undefined
    if (agents.held(sender.id)) return `${sender.name} is paused or at a limit.`
    if (from.owner === 'project' && sender.role === 'team') {
      return 'Team Leads cannot start standalone threads; spawn workers with agent instead.'
    }
    return undefined
  }

  const reachRefusal = (from: Actor, to: string): string | undefined => {
    const sender = actingAgent(from)
    const targetAgent = agents.get(to)
    const targetOwner = targetAgent ? undefined : workerOwner(to)

    if (sender) {
      if (targetAgent) {
        if (from.owner === 'project') return agents.canMessage(sender.id, targetAgent.id)
        return targetAgent.id === sender.id ? undefined : 'Workers can only communicate with their own Team Lead.'
      }
      if (targetOwner) {
        if (from.owner === 'project' && targetOwner.id === sender.id) return undefined
        if (from.owner === 'thread' && from.id === to) return undefined
        return 'Project agents can only reach their own workers.'
      }
      return 'Project agents can only communicate within their project hierarchy.'
    }

    if (targetAgent) {
      return targetAgent.role === 'team'
        ? 'Only the Project Lead can reach a Team Lead directly.'
        : 'Only the user and Team Leads can reach this Project Lead.'
    }
    if (targetOwner) return 'Only its Team Lead can reach this project worker.'
    return undefined
  }

  const outgoing = (message: Outgoing, from: Actor, to: string): Outgoing => {
    if (message.kind === 'refused') return message
    const reason = reachRefusal(from, to)
    return reason ? { kind: 'refused', reason } : message
  }

  return { startRefusal, reachRefusal, outgoing }
}

export { createReach, messageProblem }
