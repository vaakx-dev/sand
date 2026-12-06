import type { AgentChildSummary, AgentStatus } from '@sand/agents/contract'
import type { Tone } from '@sand/ui-kit/contract'
import type { Thread } from '@sand/web-client/contract'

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

const threadChildStatus = (thread: Pick<Thread, 'running' | 'waiting' | 'childWaiting' | 'ended'>): AgentStatus => {
  if (thread.waiting || thread.childWaiting) return 'waiting'
  if (thread.running) return 'working'
  if (thread.ended?.error) return 'failed'
  return 'idle'
}

const threadAsChild = (parentId: string, thread: Thread): AgentChildSummary => {
  const status = threadChildStatus(thread)
  const name = thread.info.title || 'Subagent'
  const updated = thread.running ? (thread.started ?? thread.info.updated) : thread.info.updated
  return {
    id: thread.id,
    role: 'sub',
    parent: parentId,
    name,
    initial: name.trim().slice(0, 1).toUpperCase() || 'S',
    color: 'grey',
    status,
    ...(thread.waiting && { waiting: thread.waiting.kind }),
    paused: false,
    spent: 0,
    created: thread.info.created,
    updated,
    talked: thread.info.talked,
    ...(!thread.running && { finishedAt: thread.info.updated }),
  }
}

const mergeChildren = (parentId: string, unified: AgentChildSummary[], threadChildren: Thread[]): AgentChildSummary[] => {
  const seen = new Set(unified.map(child => child.id))
  const extras = threadChildren.filter(thread => !seen.has(thread.id)).map(thread => threadAsChild(parentId, thread))
  return extras.length ? [...unified, ...extras] : unified
}

const statusBadgeOf = (status: AgentStatus, paused: boolean): { label: string; tone: Tone } =>
  paused ? { label: 'Paused', tone: 'neutral' } : STATUS_BADGE[status]

export { groupChildren, isAgentActive, matchesFilter, mergeChildren, statusBadgeOf, threadAsChild, type AgentGroups }
