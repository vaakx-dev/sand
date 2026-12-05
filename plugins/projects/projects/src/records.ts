import type { CapOverrides } from '@sand/metering'
import type { Database } from 'bun:sqlite'
import type { ProjectAgent, ProjectAgentRole, ProjectJob } from './contract'

type AgentRow = {
  id: string
  project_id: string
  role: ProjectAgentRole
  name: string
  domain: string
  parent_id: string | null
  paused: number
  budget: number | null
  turns_per_hour: number | null
  turns_per_day: number | null
  tokens_per_hour: number | null
  tokens_per_day: number | null
  created: number
  updated: number
}

type JobRow = {
  id: string
  agent_id: string
  title: string
  goal: string
  done: number
  paused: number
  created: number
  updated: number
}

function capsFrom(row: AgentRow): CapOverrides {
  const caps: CapOverrides = {}
  if (row.turns_per_hour !== null) caps.turnsPerHour = row.turns_per_hour
  if (row.turns_per_day !== null) caps.turnsPerDay = row.turns_per_day
  if (row.tokens_per_hour !== null) caps.tokensPerHour = row.tokens_per_hour
  if (row.tokens_per_day !== null) caps.tokensPerDay = row.tokens_per_day
  return caps
}

function agentFrom(row: AgentRow): ProjectAgent {
  return {
    id: row.id,
    projectId: row.project_id,
    role: row.role,
    name: row.name,
    domain: row.domain,
    ...(row.parent_id !== null && { parentId: row.parent_id }),
    paused: Boolean(row.paused),
    ...(row.budget !== null && { budget: row.budget }),
    caps: capsFrom(row),
    created: row.created,
    updated: row.updated,
  }
}

function agentRow(agent: ProjectAgent): AgentRow {
  return {
    id: agent.id,
    project_id: agent.projectId,
    role: agent.role,
    name: agent.name,
    domain: agent.domain,
    parent_id: agent.parentId ?? null,
    paused: agent.paused ? 1 : 0,
    budget: agent.budget ?? null,
    turns_per_hour: agent.caps.turnsPerHour ?? null,
    turns_per_day: agent.caps.turnsPerDay ?? null,
    tokens_per_hour: agent.caps.tokensPerHour ?? null,
    tokens_per_day: agent.caps.tokensPerDay ?? null,
    created: agent.created,
    updated: agent.updated,
  }
}

function jobFrom(row: JobRow): ProjectJob {
  return {
    id: row.id,
    agentId: row.agent_id,
    title: row.title,
    goal: row.goal,
    done: Boolean(row.done),
    paused: Boolean(row.paused),
    created: row.created,
    updated: row.updated,
  }
}

function jobRow(job: ProjectJob): JobRow {
  return {
    id: job.id,
    agent_id: job.agentId,
    title: job.title,
    goal: job.goal,
    done: job.done ? 1 : 0,
    paused: job.paused ? 1 : 0,
    created: job.created,
    updated: job.updated,
  }
}

function createRecords(db: Database) {
  const selectAllAgents = db.query<AgentRow, []>('select * from project_agents order by created asc')
  const selectProjectAgents = db.query<AgentRow, { project_id: string }>(
    'select * from project_agents where project_id = $project_id order by created asc',
  )
  const selectAgent = db.query<AgentRow, { id: string }>('select * from project_agents where id = $id')
  const selectLead = db.query<AgentRow, { project_id: string }>(
    "select * from project_agents where project_id = $project_id and role = 'lead' order by created asc limit 1",
  )
  const selectTeams = db.query<AgentRow, { project_id: string }>(
    "select * from project_agents where project_id = $project_id and role = 'team' order by created asc",
  )
  const upsertAgent = db.query<unknown, AgentRow>(
    `insert or replace into project_agents (
      id, project_id, role, name, domain, parent_id, paused, budget,
      turns_per_hour, turns_per_day, tokens_per_hour, tokens_per_day, created, updated
    ) values (
      $id, $project_id, $role, $name, $domain, $parent_id, $paused, $budget,
      $turns_per_hour, $turns_per_day, $tokens_per_hour, $tokens_per_day, $created, $updated
    )`,
  )
  const deleteAgent = db.query<unknown, { id: string }>('delete from project_agents where id = $id')

  const selectJobs = db.query<JobRow, { agent_id: string }>('select * from project_jobs where agent_id = $agent_id order by created asc')
  const selectJob = db.query<JobRow, { id: string }>('select * from project_jobs where id = $id')
  const upsertJob = db.query<unknown, JobRow>(
    `insert or replace into project_jobs (id, agent_id, title, goal, done, paused, created, updated)
     values ($id, $agent_id, $title, $goal, $done, $paused, $created, $updated)`,
  )
  const deleteJob = db.query<unknown, { id: string }>('delete from project_jobs where id = $id')
  const deleteAgentJobs = db.query<unknown, { agent_id: string }>('delete from project_jobs where agent_id = $agent_id')

  return {
    listAgents: (projectId?: string) =>
      (projectId ? selectProjectAgents.all({ project_id: projectId }) : selectAllAgents.all()).map(agentFrom),
    getAgent: (id: string) => {
      const row = selectAgent.get({ id })
      return row ? agentFrom(row) : undefined
    },
    leadOf: (projectId: string) => {
      const row = selectLead.get({ project_id: projectId })
      return row ? agentFrom(row) : undefined
    },
    teamsOf: (projectId: string) => selectTeams.all({ project_id: projectId }).map(agentFrom),
    saveAgent: (agent: ProjectAgent) => void upsertAgent.run(agentRow(agent)),
    removeAgent: (id: string) => void deleteAgent.run({ id }),

    listJobs: (agentId: string) => selectJobs.all({ agent_id: agentId }).map(jobFrom),
    getJob: (id: string) => {
      const row = selectJob.get({ id })
      return row ? jobFrom(row) : undefined
    },
    saveJob: (job: ProjectJob) => void upsertJob.run(jobRow(job)),
    removeJob: (id: string) => void deleteJob.run({ id }),
    removeAgentJobs: (agentId: string) => void deleteAgentJobs.run({ agent_id: agentId }),
  }
}

type Records = ReturnType<typeof createRecords>

export { createRecords, type Records }
