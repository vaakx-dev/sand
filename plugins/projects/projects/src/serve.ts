import { server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import type { Context } from 'drydock'
import {
  projectAgentRemove,
  type ProjectAgents,
  projectAgentsList,
  projectAgentUpdate,
  projectJobCreate,
  projectJobRemove,
  projectJobsList,
  projectJobUpdate,
  projectLeadOpen,
  projectTeamCreate,
} from './contract'

function serveProjects(ctx: Context, agents: ProjectAgents) {
  const requireSummary = (id: string) => {
    const found = agents.summary(id)
    if (!found) throw new Error(`No project agent ${id}`)
    return found
  }

  return ctx.watch(server, found => {
    if (!found) return
    return joinDisposers(
      found.handle(projectLeadOpen, ({ projectId }) => {
        const lead = agents.ensureLead(projectId)
        const all = agents.summaries(projectId)
        const leadSummary = all.find(agent => agent.id === lead.id) ?? requireSummary(lead.id)
        const teams = all.filter(agent => agent.role === 'team')
        return { lead: leadSummary, teams }
      }),
      found.handle(projectAgentsList, ({ projectId }) => ({ agents: agents.summaries(projectId) })),
      found.handle(projectTeamCreate, input => {
        const created = agents.createTeam(input)
        return { agent: requireSummary(created.id) }
      }),
      found.handle(projectAgentUpdate, ({ id, ...patch }) => {
        const updated = agents.update(id, patch)
        return { agent: requireSummary(updated.id) }
      }),
      found.handle(projectAgentRemove, async ({ id }) => ({ removed: await agents.remove(id) })),
      found.handle(projectJobsList, ({ agentId }) => ({ jobs: agents.jobs(agentId) })),
      found.handle(projectJobCreate, ({ agentId, ...input }) => ({ job: agents.createJob(agentId, input) })),
      found.handle(projectJobUpdate, ({ id, ...patch }) => ({ job: agents.updateJob(id, patch) })),
      found.handle(projectJobRemove, ({ id }) => ({ removed: agents.removeJob(id) })),
    )
  })
}

export { serveProjects }
