import type { ProjectAgentStatus, ProjectAgentSummary } from '@sand/projects/contract'
import type { WorkState } from '@sand/ui-kit/contract'
import type { Status } from '@sand/ui-shell/contract'
import { plural } from '@sand/util'

interface ProjectRollup {
  status?: Status
  detail?: string
  workers: number
}

const WORK_STATES: Record<ProjectAgentStatus, WorkState> = {
  idle: 'idle',
  working: 'running',
  waiting: 'waiting',
  paused: 'idle',
  limited: 'waiting',
}

const STATUS_LABELS: Record<ProjectAgentStatus, string> = {
  idle: 'Idle',
  working: 'Working',
  waiting: 'Waiting',
  paused: 'Paused',
  limited: 'At limit',
}

const SHELL_STATUS: Record<ProjectAgentStatus, Status | undefined> = {
  idle: undefined,
  working: 'running',
  waiting: 'waiting',
  paused: undefined,
  limited: 'waiting',
}

const agentWorkState = (status: ProjectAgentStatus): WorkState => WORK_STATES[status]

const agentStatusLabel = (status: ProjectAgentStatus): string => STATUS_LABELS[status]

const agentShellStatus = (status: ProjectAgentStatus): Status | undefined => SHELL_STATUS[status]

const rollupDetail = (agents: ProjectAgentSummary[], workers: number): string | undefined => {
  if (workers > 0) return plural(workers, 'worker')
  if (agents.some(agent => agent.status === 'waiting')) return 'Waiting'
  if (agents.some(agent => agent.status === 'limited')) return 'At limit'
  if (agents.some(agent => agent.status === 'working')) return 'Working'
  const teams = agents.filter(agent => agent.role === 'team').length
  if (teams > 0) return plural(teams, 'team lead')
  const lead = agents.find(agent => agent.role === 'lead')
  return lead?.paused ? 'Paused' : undefined
}

const rollupProject = (agents: ProjectAgentSummary[]): ProjectRollup => {
  const workers = agents.reduce((sum, agent) => sum + agent.workers, 0)
  const waiting = agents.some(agent => agent.status === 'waiting' || agent.status === 'limited')
  const working = agents.some(agent => agent.status === 'working') || workers > 0
  const status: Status | undefined = waiting ? 'waiting' : working ? 'running' : undefined
  const detail = rollupDetail(agents, workers)
  return { ...(status && { status }), ...(detail && { detail }), workers }
}

const formatMoney = (amount: number) => `$${amount.toFixed(2)}`

const formatBudget = (spent: number, budget?: number): string | undefined => {
  if (budget !== undefined) return `${formatMoney(spent)} / ${formatMoney(budget)}`
  return spent > 0 ? `${formatMoney(spent)} spent` : undefined
}

const teamSummary = (teams: ProjectAgentSummary[]): string => {
  if (!teams.length) return 'None'
  let working = 0
  let waiting = 0
  let paused = 0
  let idle = 0
  for (const lead of teams) {
    if (lead.status === 'working') working++
    else if (lead.status === 'waiting' || lead.status === 'limited') waiting++
    else if (lead.status === 'paused') paused++
    else idle++
  }
  const parts: string[] = []
  if (working) parts.push(`${working} working`)
  if (waiting) parts.push(`${waiting} waiting`)
  if (idle) parts.push(`${idle} idle`)
  if (paused) parts.push(`${paused} paused`)
  return parts.join(' · ')
}

export { agentShellStatus, agentStatusLabel, agentWorkState, formatBudget, rollupProject, teamSummary, type ProjectRollup }
