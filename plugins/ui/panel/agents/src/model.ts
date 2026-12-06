import type { AgentChildSummary, AgentStatus } from '@sand/agents/contract'
import type { Tone } from '@sand/ui-kit/contract'

interface AgentGroups {
  internal: AgentChildSummary[]
  sub: AgentChildSummary[]
}

const STATUS_BADGE: Record<AgentStatus, { label: string; tone: Tone }> = {
  working: { label: 'Working', tone: 'run' },
  waiting: { label: 'Waiting', tone: 'warning' },
  failed: { label: 'Failed', tone: 'danger' },
  idle: { label: 'Idle', tone: 'neutral' },
}

const isAgentActive = (agent: Pick<AgentChildSummary, 'status' | 'waiting'>) =>
  agent.status === 'working' || agent.status === 'waiting' || agent.waiting !== undefined

const matchesFilter = (agent: AgentChildSummary, query: string) => {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return agent.name.toLowerCase().includes(needle) || agent.role.toLowerCase().includes(needle)
}

const childOrder = (left: AgentChildSummary, right: AgentChildSummary) => {
  const leftActive = isAgentActive(left) ? 1 : 0
  const rightActive = isAgentActive(right) ? 1 : 0
  if (leftActive !== rightActive) return rightActive - leftActive
  const leftTime = left.finishedAt ?? left.updated
  const rightTime = right.finishedAt ?? right.updated
  if (leftTime !== rightTime) return rightTime - leftTime
  return left.name.localeCompare(right.name)
}

const groupChildren = (children: AgentChildSummary[], query: string): AgentGroups => {
  const internal: AgentChildSummary[] = []
  const sub: AgentChildSummary[] = []
  for (const child of children) {
    if (!matchesFilter(child, query)) continue
    if (child.role === 'internal') internal.push(child)
    else sub.push(child)
  }
  internal.sort(childOrder)
  sub.sort(childOrder)
  return { internal, sub }
}

const statusBadgeOf = (status: AgentStatus, paused: boolean): { label: string; tone: Tone } =>
  paused ? { label: 'Paused', tone: 'neutral' } : STATUS_BADGE[status]

export { groupChildren, isAgentActive, matchesFilter, statusBadgeOf, type AgentGroups }
