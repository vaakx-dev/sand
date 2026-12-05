import { wireHello } from '@sand/devices-contract'
import {
  projectAgentRemove,
  projectAgentsChange,
  projectAgentsList,
  projectAgentUpdate,
  projectLeadOpen,
  projectTeamCreate,
  type ProjectAgentSummary,
} from '@sand/projects/contract'
import { derive, sig } from '@vaakx-dev/vrui'
import type { ProjectsContext } from './context'

interface TeamCreateInput {
  projectId: string
  name: string
  domain?: string
  budget?: number
}

interface AgentUpdateInput {
  id: string
  name?: string
  domain?: string
  paused?: boolean
  budget?: number | null
}

const byProject = (agents: ProjectAgentSummary[]) => {
  const grouped = new Map<string, ProjectAgentSummary[]>()
  for (const agent of agents) {
    const list = grouped.get(agent.projectId)
    if (list) list.push(agent)
    else grouped.set(agent.projectId, [agent])
  }
  return grouped
}

const projectStore = (ctx: ProjectsContext) => {
  const agents = sig<ProjectAgentSummary[] | undefined>(undefined)
  const grouped = derive(() => byProject(agents.get() ?? []))
  const indexed = derive(() => new Map((agents.get() ?? []).map(agent => [agent.id, agent])))
  const opening = new Map<string, Promise<ProjectAgentSummary | undefined>>()
  const openedProjects = new Set<string>()

  const replaceProject = (projectId: string, next: ProjectAgentSummary[]) => {
    agents.update(current => [...(current ?? []).filter(agent => agent.projectId !== projectId), ...next])
  }

  const upsertAgent = (updated: ProjectAgentSummary) => {
    agents.update(current => [...(current ?? []).filter(agent => agent.id !== updated.id), updated])
    return updated
  }

  const dropAgent = (id: string) => {
    agents.update(current => current?.filter(agent => agent.id !== id))
  }

  const refreshAll = async () => {
    const result = await ctx.wire.call(projectAgentsList, {}).catch(() => undefined)
    if (result) agents.set(result.agents)
  }

  const refreshProject = async (projectId: string) => {
    const result = await ctx.wire.call(projectAgentsList, { projectId }).catch(() => undefined)
    if (result) replaceProject(projectId, result.agents)
  }

  const openLead = (projectId: string) => {
    openedProjects.add(projectId)
    const existing = opening.get(projectId)
    if (existing) return existing
    const pending = ctx.wire
      .call(projectLeadOpen, { projectId })
      .then(({ lead, teams }) => {
        replaceProject(projectId, [lead, ...teams])
        return lead
      })
      .catch(() => undefined)
      .finally(() => opening.delete(projectId))
    opening.set(projectId, pending)
    return pending
  }

  const greeted = () => {
    void refreshAll()
    for (const projectId of openedProjects) void openLead(projectId)
  }

  ctx.on(wireHello, greeted)
  if (ctx.wire.ready()) greeted()
  ctx.effect(() => ctx.wire.on(projectAgentsChange, ({ projectId }) => void refreshProject(projectId)))

  return {
    ready: () => agents.get() !== undefined,
    agents: (projectId: string) => grouped.get().get(projectId) ?? [],
    lead: (projectId: string) => grouped.get().get(projectId)?.find(agent => agent.role === 'lead'),
    teams: (projectId: string) => (grouped.get().get(projectId) ?? []).filter(agent => agent.role === 'team'),
    find: (id: string) => indexed.get().get(id),
    openLead,
    createTeam: (input: TeamCreateInput) => ctx.wire.call(projectTeamCreate, input).then(({ agent }) => upsertAgent(agent)),
    updateAgent: (input: AgentUpdateInput) => ctx.wire.call(projectAgentUpdate, input).then(({ agent }) => upsertAgent(agent)),
    removeAgent: (id: string) => ctx.wire.call(projectAgentRemove, { id }).then(() => dropAgent(id)),
  }
}

type ProjectStore = ReturnType<typeof projectStore>

export { projectStore, type AgentUpdateInput, type ProjectStore, type TeamCreateInput }
