import type { AgentRole, AgentSummary, ChildAgentRole } from '@sand/agents/contract'

interface ClientAgents {
  loaded(): boolean
  list(): AgentSummary[]
  get(id: string): AgentSummary | undefined
  children(parentId: string, role?: ChildAgentRole): AgentSummary[]
  byRole(role: AgentRole): AgentSummary[]
  roleOf(id: string): AgentRole | undefined
  keep(agent: AgentSummary): AgentSummary
  drop(id: string): void
}

export type { ClientAgents }
