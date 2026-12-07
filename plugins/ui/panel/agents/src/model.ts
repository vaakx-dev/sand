import type { ActiveDescendantSummary, AgentChildSummary, AgentStatus } from '@sand/agents/contract'
import type { FaceState, Tone } from '@sand/ui-kit/contract'

interface AgentGroups {
  internal: AgentChildSummary[]
  sub: AgentChildSummary[]
}

interface DescendantRow {
  item: ActiveDescendantSummary
  depth: number
}

const MAX_DESCENDANT_DEPTH = 3

const STATUS_BADGE: Record<AgentStatus, { label: string; tone: Tone }> = {
  working: { label: 'Working', tone: 'run' },
  waiting: { label: 'Waiting', tone: 'warning' },
  failed: { label: 'Failed', tone: 'danger' },
  idle: { label: 'Idle', tone: 'neutral' },
}

const isAgentActive = (agent: Pick<AgentChildSummary, 'status' | 'waiting' | 'activeDescendants'>) =>
  agent.status === 'working' ||
  agent.status === 'waiting' ||
  agent.waiting !== undefined ||
  (agent.activeDescendants ?? 0) > 0

const matchesFilter = (agent: AgentChildSummary, query: string) => {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  if (agent.name.toLowerCase().includes(needle) || agent.role.toLowerCase().includes(needle)) return true
  return (
    agent.activeDescendantList?.some(
      descendant => descendant.name.toLowerCase().includes(needle) || descendant.role.toLowerCase().includes(needle),
    ) ?? false
  )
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

const childBadgeOf = (
  child: Pick<AgentChildSummary, 'status' | 'paused' | 'waiting' | 'activeDescendants' | 'waitingDescendants'>,
): { label: string; tone: Tone } => {
  if (child.paused) return { label: 'Paused', tone: 'neutral' }
  if (child.status === 'waiting' || child.waiting !== undefined) return STATUS_BADGE.waiting
  if (child.status === 'working') return STATUS_BADGE.working
  const waitingDescendants = child.waitingDescendants ?? 0
  if (waitingDescendants > 0) return { label: `Waiting · ${waitingDescendants}`, tone: 'warning' }
  const activeDescendants = child.activeDescendants ?? 0
  if (activeDescendants > 0) return { label: `${activeDescendants} ${activeDescendants === 1 ? 'subagent' : 'subagents'}`, tone: 'run' }
  return STATUS_BADGE[child.status]
}

const childFaceState = (
  child: Pick<AgentChildSummary, 'status' | 'waiting' | 'activeDescendants' | 'waitingDescendants'>,
): FaceState | undefined => {
  if (child.status === 'waiting' || child.waiting !== undefined || (child.waitingDescendants ?? 0) > 0) return 'waiting'
  if (child.status === 'working' || (child.activeDescendants ?? 0) > 0) return 'running'
  return undefined
}

const descendantRowsOf = (parentId: string, list: ActiveDescendantSummary[] | undefined): DescendantRow[] => {
  if (!list?.length) return []
  const depths = new Map<string, number>([[parentId, 0]])
  return list.map(item => {
    const depth = Math.min(MAX_DESCENDANT_DEPTH, (depths.get(item.parent) ?? 0) + 1)
    depths.set(item.id, depth)
    return { item, depth }
  })
}

export {
  childBadgeOf,
  childFaceState,
  descendantRowsOf,
  groupChildren,
  isAgentActive,
  matchesFilter,
  statusBadgeOf,
  type AgentGroups,
  type DescendantRow,
}
