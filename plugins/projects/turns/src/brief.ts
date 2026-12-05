import type { Session } from '@sand/chats/contract'
import type { ProjectAgent, ProjectAgents, ProjectJob } from '@sand/projects/contract'
import { instructions, jobBlock, teamLine } from './instructions'

const signatureOf = (agent: ProjectAgent, teams: ProjectAgent[], jobs: ProjectJob[]) =>
  [agent.role, agent.name, agent.domain, ...teams.map(teamLine), ...jobs.map(jobBlock)].join('\n')

const projectBrief = (agents: ProjectAgents) => {
  const briefed = new Map<string, string>()

  const contextOf = (agent: ProjectAgent) => ({
    teams: agent.role === 'lead' ? agents.teamsOf(agent.projectId) : [],
    jobs: agents.jobs(agent.id),
  })

  const base = (parts: string[], session: Session) => {
    const agent = session.owner === 'project' ? agents.get(session.id) : undefined
    if (!agent) return parts
    const { teams, jobs } = contextOf(agent)
    briefed.set(agent.id, signatureOf(agent, teams, jobs))
    return instructions(parts, agent, teams, jobs)
  }

  const stale = (id: string) => {
    const agent = agents.get(id)
    if (!agent) return false
    const { teams, jobs } = contextOf(agent)
    return briefed.get(id) !== signatureOf(agent, teams, jobs)
  }

  return { base, stale }
}

export { projectBrief }
