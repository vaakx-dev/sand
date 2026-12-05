import type { Conversation } from '@sand/engine/contract'
import type { ToolLoad, ToolMeta, Tools } from '@sand/tools/contract'
import { joinDisposers } from '@sand/util'
import type { ProjectAgentRole, ProjectAgents } from './contract'

const ALWAYS_BLOCKED = new Set(['edit', 'write', 'shell', 'powershell', 'run_background'])

const ROLE_BLOCKED: Record<ProjectAgentRole, ReadonlySet<string>> = {
  lead: new Set(['agent', 'lead_report', 'lead_ask']),
  team: new Set(['team_create', 'team_update', 'team_remove', 'team_list', 'team_send', 'team_ask', 'thread_start']),
}

const ROLE_ALWAYS: Record<ProjectAgentRole, ReadonlySet<string>> = {
  lead: new Set(['team_create', 'team_update', 'team_remove', 'team_list', 'team_send', 'team_ask', 'project_reply']),
  team: new Set(['lead_report', 'lead_ask', 'project_reply', 'agent', 'answer_agent']),
}

function usesComputer(tool: ToolMeta): boolean {
  return tool.group === 'computer' || Boolean(tool.needs?.includes('computer'))
}

function roleOf(agents: ProjectAgents, conversation: Conversation): ProjectAgentRole | undefined {
  if (conversation.owner !== 'project') return undefined
  return agents.get(conversation.id)?.role
}

function allowedFor(agents: ProjectAgents, tool: ToolMeta, conversation: Conversation): boolean {
  const role = roleOf(agents, conversation)
  if (!role) return true
  if (ALWAYS_BLOCKED.has(tool.name) || usesComputer(tool)) return false
  return !ROLE_BLOCKED[role].has(tool.name)
}

function defaultLoadFor(agents: ProjectAgents, tool: ToolMeta, conversation: Conversation): ToolLoad | undefined {
  const role = roleOf(agents, conversation)
  if (!role) return undefined
  return ROLE_ALWAYS[role].has(tool.name) ? 'always' : undefined
}

function registerPolicies(tools: Tools, agents: ProjectAgents) {
  return joinDisposers(
    tools.restrict((tool, conversation) => allowedFor(agents, tool, conversation)),
    tools.defaults((tool, conversation) => defaultLoadFor(agents, tool, conversation)),
  )
}

export { registerPolicies }
