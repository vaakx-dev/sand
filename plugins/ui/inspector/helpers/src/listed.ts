import { RECENT_CHILDREN_LIMIT, type AgentChildSummary, type AgentDetails, type AgentStatus } from '@sand/agents/contract'
import type { Status } from '@sand/ui-shell/contract'
import type { Thread } from '@sand/web-client/contract'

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

const mergeSnapshot = (parentId: string, snapshot: ChildrenSnapshot | undefined, threadChildren: Thread[]): ChildrenSnapshot | undefined => {
  if (!threadChildren.length) return snapshot
  const active = snapshot?.activeChildren ?? []
  const recent = snapshot?.recentChildren ?? []
  const seen = new Set([...active.map(child => child.id), ...recent.map(child => child.id)])
  const extras = threadChildren.filter(thread => !seen.has(thread.id)).map(thread => threadAsChild(parentId, thread))
  if (!extras.length) return snapshot
  const extraActive = extras.filter(childActive)
  const extraRecent = extras.filter(child => !childActive(child))
  return {
    activeChildren: [...active, ...extraActive],
    recentChildren: [...recent, ...extraRecent],
    childCount: (snapshot?.childCount ?? 0) + extras.length,
  }
}

export { childActive, childSections, childStatus, mergeSnapshot, threadAsChild, type ChildSections, type ChildrenSnapshot }
