import type { Session } from '@sand/chats/contract'
import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import type { CapOverrides, Hold, Limit } from '@sand/metering'
import { service } from 'drydock'

type ProjectAgentRole = 'lead' | 'team'

type ProjectAgentStatus = 'idle' | 'working' | 'waiting' | 'paused' | 'limited'

interface ProjectAgent {
  id: string
  projectId: string
  role: ProjectAgentRole
  name: string
  domain: string
  parentId?: string
  paused: boolean
  budget?: number
  caps: CapOverrides
  created: number
  updated: number
}

interface ProjectAgentSummary extends ProjectAgent {
  status: ProjectAgentStatus
  spent: number
  limit?: Limit
  hold?: Hold
  workers: number
}

interface ProjectJob {
  id: string
  agentId: string
  title: string
  goal: string
  done: boolean
  paused: boolean
  created: number
  updated: number
}

interface CreateTeamInput {
  projectId: string
  name: string
  domain?: string
  budget?: number
  caps?: CapOverrides
  paused?: boolean
}

interface ProjectAgentPatch {
  name?: string
  domain?: string
  paused?: boolean
  budget?: number | null
  caps?: CapOverrides
}

interface CreateJobInput {
  title: string
  goal?: string
  done?: boolean
  paused?: boolean
}

interface ProjectJobPatch {
  title?: string
  goal?: string
  done?: boolean
  paused?: boolean
}

interface ProjectAgents {
  list(projectId?: string): ProjectAgent[]
  get(id: string): ProjectAgent | undefined
  leadOf(projectId: string): ProjectAgent | undefined
  ensureLead(projectId: string): ProjectAgent
  teamsOf(projectId: string): ProjectAgent[]
  createTeam(input: CreateTeamInput): ProjectAgent
  update(id: string, patch: ProjectAgentPatch): ProjectAgent
  remove(id: string): Promise<boolean>
  summary(id: string): ProjectAgentSummary | undefined
  summaries(projectId?: string): ProjectAgentSummary[]
  held(id: string): boolean
  billTurn(turn: string, payer: string, session?: string): void
  jobs(agentId: string): ProjectJob[]
  createJob(agentId: string, input: CreateJobInput): ProjectJob
  updateJob(id: string, patch: ProjectJobPatch): ProjectJob
  removeJob(id: string): boolean
  canMessage(fromId: string, toId: string): string | undefined
  sessionOf(id: string): Session
}

const projectAgents = service<ProjectAgents>('projectAgents')

const capOverrides = schema(z =>
  z.object({
    turnsPerHour: z.number().int().positive().nullable().optional(),
    turnsPerDay: z.number().int().positive().nullable().optional(),
    tokensPerHour: z.number().int().positive().nullable().optional(),
    tokensPerDay: z.number().int().positive().nullable().optional(),
  }),
)

const projectLeadOpen = request('projects.lead.open', {
  input: z => z.object({ projectId: z.string().min(1) }),
  output: type<{ lead: ProjectAgentSummary; teams: ProjectAgentSummary[] }>(),
  callers: 'any',
})

const projectAgentsList = request('projects.agents.list', {
  input: z => z.object({ projectId: z.string().min(1).optional() }),
  output: type<{ agents: ProjectAgentSummary[] }>(),
  callers: 'any',
})

const projectTeamCreate = request('projects.team.create', {
  input: z =>
    z.object({
      projectId: z.string().min(1),
      name: z.string().trim().min(1).max(60),
      domain: z.string().trim().max(200).optional(),
      budget: z.number().nonnegative().optional(),
      caps: capOverrides(z).optional(),
      paused: z.boolean().optional(),
    }),
  output: type<{ agent: ProjectAgentSummary }>(),
  callers: 'any',
})

const projectAgentUpdate = request('projects.agent.update', {
  input: z =>
    z.object({
      id: z.string().min(1),
      name: z.string().trim().min(1).max(60).optional(),
      domain: z.string().trim().max(200).optional(),
      paused: z.boolean().optional(),
      budget: z.number().nonnegative().nullable().optional(),
      caps: capOverrides(z).optional(),
    }),
  output: type<{ agent: ProjectAgentSummary }>(),
  callers: 'any',
})

const projectAgentRemove = request('projects.agent.remove', {
  input: z => z.object({ id: z.string().min(1) }),
  output: type<{ removed: boolean }>(),
  callers: 'any',
})

const projectJobsList = request('projects.jobs.list', {
  input: z => z.object({ agentId: z.string().min(1) }),
  output: type<{ jobs: ProjectJob[] }>(),
  callers: 'any',
})

const projectJobCreate = request('projects.job.create', {
  input: z =>
    z.object({
      agentId: z.string().min(1),
      title: z.string().trim().min(1).max(120),
      goal: z.string().trim().max(2_000).optional(),
      done: z.boolean().optional(),
      paused: z.boolean().optional(),
    }),
  output: type<{ job: ProjectJob }>(),
  callers: 'any',
})

const projectJobUpdate = request('projects.job.update', {
  input: z =>
    z.object({
      id: z.string().min(1),
      title: z.string().trim().min(1).max(120).optional(),
      goal: z.string().trim().max(2_000).optional(),
      done: z.boolean().optional(),
      paused: z.boolean().optional(),
    }),
  output: type<{ job: ProjectJob }>(),
  callers: 'any',
})

const projectJobRemove = request('projects.job.remove', {
  input: z => z.object({ id: z.string().min(1) }),
  output: type<{ removed: boolean }>(),
  callers: 'any',
})

const projectAgentsChange = wireEvent<{ projectId: string }>('projects.agents.change')

const projectJobsChange = wireEvent<{ agentId: string }>('projects.jobs.change')

export {
  projectAgentRemove,
  projectAgents,
  projectAgentsChange,
  projectAgentsList,
  projectAgentUpdate,
  projectJobCreate,
  projectJobRemove,
  projectJobsChange,
  projectJobsList,
  projectJobUpdate,
  projectLeadOpen,
  projectTeamCreate,
  type CreateJobInput,
  type CreateTeamInput,
  type ProjectAgent,
  type ProjectAgentPatch,
  type ProjectAgentRole,
  type ProjectAgents,
  type ProjectAgentStatus,
  type ProjectAgentSummary,
  type ProjectJob,
  type ProjectJobPatch,
}
