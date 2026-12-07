import { RECENT_CHILDREN_LIMIT, type AgentChildSummary, type AgentDetails } from '@sand/agents/contract'
import type { Status } from '@sand/ui-shell/contract'

type ChildrenSnapshot = Pick<AgentDetails, 'activeChildren' | 'recentChildren' | 'childCount'>

interface ChildSections {
  active: AgentChildSummary[]
  recent: AgentChildSummary[]
  total: number
}

const EMPTY_SECTIONS: ChildSections = { active: [], recent: [], total: 0 }

const childActive = (child: AgentChildSummary) => child.status === 'working' || child.status === 'waiting'

const childStatus = (child: AgentChildSummary): Status => {
  switch (child.status) {
    case 'working':
      return 'running'
    case 'waiting':
      return 'waiting'
    case 'failed':
      return 'failed'
    case 'idle':
      return 'done'
  }
}

const newestUpdated = (left: AgentChildSummary, right: AgentChildSummary) => right.updated - left.updated

const newestFinished = (left: AgentChildSummary, right: AgentChildSummary) =>
  (right.finishedAt ?? right.updated) - (left.finishedAt ?? left.updated)

const childSections = (snapshot: ChildrenSnapshot | undefined): ChildSections => {
  if (!snapshot) return EMPTY_SECTIONS
  const active = snapshot.activeChildren.toSorted(newestUpdated)
  const activeIds = new Set(active.map(child => child.id))
  const recent = snapshot.recentChildren
    .filter(child => !activeIds.has(child.id))
    .toSorted(newestFinished)
    .slice(0, RECENT_CHILDREN_LIMIT)
  const total = Math.max(snapshot.childCount, active.length + recent.length)
  return { active, recent, total }
}

export { childActive, childSections, childStatus, type ChildSections, type ChildrenSnapshot }
