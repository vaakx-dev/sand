import {
  type Agent,
  type AgentChildSummary,
  type AgentRole,
  type AgentStatus,
  type AgentSummary,
  isTopLevel,
  RECENT_CHILDREN_LIMIT,
} from './contract'

interface RoleTransition {
  role: AgentRole
  parent?: string
}

interface PartitionedChildren {
  activeChildren: AgentChildSummary[]
  recentChildren: AgentChildSummary[]
  childCount: number
}

function isActiveStatus(status: AgentStatus): boolean {
  return status === 'working' || status === 'waiting'
}

type RoleNode = Pick<Agent, 'id' | 'role' | 'parent'>

function validateParentAllowsChild(parent: RoleNode, childRole: AgentRole): void {
  if (parent.role === 'sub') throw new Error(`Subagent ${parent.id} cannot own children`)
  if (childRole === 'internal' && parent.role === 'thread') throw new Error(`Thread ${parent.id} cannot own internal agents`)
}

function validateCreateRole(role: AgentRole, parentId: string | undefined, roster: ReadonlyMap<string, RoleNode>): void {
  if (isTopLevel(role)) {
    if (parentId !== undefined) throw new Error(`Top-level role "${role}" cannot have a parent`)
    return
  }
  if (!parentId) throw new Error(`Child role "${role}" requires a parent`)
  const parent = roster.get(parentId)
  if (!parent) throw new Error(`Parent agent ${parentId} does not exist`)
  validateParentAllowsChild(parent, role)
}

function validateRoleTransition(current: RoleNode, nextRole: AgentRole, roster: ReadonlyMap<string, RoleNode>): RoleTransition {
  const directChildren = [...roster.values()].filter(other => other.parent === current.id)
  if (nextRole === 'sub' && directChildren.length > 0) throw new Error(`Agent ${current.id} cannot become a subagent while owning children`)
  if (nextRole === 'thread' && directChildren.some(child => child.role === 'internal')) {
    throw new Error(`Agent ${current.id} cannot become a thread while owning internal agents`)
  }
  if (isTopLevel(nextRole)) return { role: nextRole, parent: undefined }
  if (!current.parent) throw new Error(`Child role "${nextRole}" requires a parent`)
  const parent = roster.get(current.parent)
  if (!parent) throw new Error(`Parent agent ${current.parent} does not exist`)
  validateParentAllowsChild(parent, nextRole)
  return { role: nextRole, parent: current.parent }
}

function activeActivityTime(child: AgentChildSummary): number {
  return Math.max(child.talked, child.updated, child.created)
}

function recentActivityTime(child: AgentChildSummary): number {
  return Math.max(child.finishedAt ?? 0, child.talked, child.updated, child.created)
}

function compareChildrenBy(time: (child: AgentChildSummary) => number) {
  return (a: AgentChildSummary, b: AgentChildSummary) => time(b) - time(a) || b.id.localeCompare(a.id)
}

function isActiveChild(child: AgentChildSummary): boolean {
  return isActiveStatus(child.status) || (child.activeDescendants ?? 0) > 0
}

function partitionChildren(children: AgentChildSummary[]): PartitionedChildren {
  const activeChildren = children.filter(isActiveChild).sort(compareChildrenBy(activeActivityTime))
  const recentChildren = children
    .filter(child => !isActiveChild(child))
    .sort(compareChildrenBy(recentActivityTime))
    .slice(0, RECENT_CHILDREN_LIMIT)
  return { activeChildren, recentChildren, childCount: children.length }
}

function uniqueById(items: AgentSummary[], excludeId: string): AgentSummary[] {
  const seen = new Set<string>([excludeId])
  const result: AgentSummary[] = []
  for (const item of items) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    result.push(item)
  }
  return result
}

function discoverTargets(agent: AgentSummary, all: AgentSummary[]): AgentSummary[] {
  const ownChildren = all.filter(other => other.parent === agent.id)
  const parent = agent.parent ? all.find(other => other.id === agent.parent) : undefined

  if (agent.role === 'internal') {
    const siblings = agent.parent ? all.filter(other => other.parent === agent.parent && other.role === 'internal') : []
    return uniqueById([...(parent ? [parent] : []), ...siblings, ...ownChildren], agent.id)
  }

  if (agent.role === 'project') {
    const projects = all.filter(other => other.role === 'project' && !other.parent)
    return uniqueById([...projects, ...ownChildren], agent.id)
  }

  if (agent.role === 'bot') {
    const peers = all.filter(other => (other.role === 'bot' || other.role === 'project') && !other.parent)
    return uniqueById([...peers, ...ownChildren], agent.id)
  }

  if (agent.role === 'thread') return uniqueById(ownChildren, agent.id)

  return uniqueById(parent ? [parent] : [], agent.id)
}

export {
  discoverTargets,
  isActiveStatus,
  partitionChildren,
  validateCreateRole,
  validateRoleTransition,
  type PartitionedChildren,
  type RoleTransition,
}
