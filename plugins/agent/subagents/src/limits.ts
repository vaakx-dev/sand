import type { ChildAgentRole } from '@sand/agents/contract'
import type { Session } from '@sand/chats/contract'
import type { AgentLimits, AgentMeta } from '@sand/orchestrator/contract'
import { CHILD_ENTRY, type ChildAttribution, type Meta } from './meta'

interface ChildLimits extends AgentLimits {
  attribution(parent: Session, childRole: ChildAgentRole, targetId?: string): ChildAttribution
  attachChild(session: Session, attribution: ChildAttribution): void
}

function narrowed(inherited: string[] | undefined, own: string[] | undefined) {
  if (!inherited) return own
  return own ? own.filter(tool => inherited.includes(tool)) : inherited
}

function finds(meta: AgentMeta | undefined) {
  return meta?.role === 'finder'
}

function ancestorsOf(meta: Meta, parent: Session): string[] {
  const existing = meta.child(parent)
  if (existing) return [...existing.ancestors, parent.id]
  return parent.parent ? [parent.parent, parent.id] : [parent.id]
}

function createLimits(meta: Meta, maxDepth: number): ChildLimits {
  return {
    child(parent, name, own) {
      const inherited = parent && meta(parent)
      const depth = (inherited?.depth ?? 0) + 1
      if (depth > maxDepth) throw new Error(`Agents can only nest ${maxDepth} levels deep`)
      const tools = narrowed(inherited?.tools, own)
      return { ...(name && { name }), depth, ...(tools && { tools }), ...(finds(inherited) && { role: 'finder' as const }) }
    },
    give(session, limits) {
      session.append('agent', limits)
      meta.set(session.id, limits)
    },
    covers(caller, target) {
      const own = meta(caller)
      const theirs = meta(target)
      const allowed = own?.tools
      const tools = !allowed || Boolean(theirs?.tools?.every(tool => allowed.includes(tool)))
      return tools && (!finds(own) || finds(theirs))
    },
    attribution(parent, childRole, targetId) {
      const inherited = meta(parent)
      const depth = (inherited?.depth ?? 0) + 1
      if (depth > maxDepth) throw new Error(`Agents can only nest ${maxDepth} levels deep`)
      const ancestors = ancestorsOf(meta, parent)
      if (ancestors.length > maxDepth) throw new Error(`Agent hop limit (${maxDepth}) exceeded`)
      if (targetId && ancestors.includes(targetId)) throw new Error(`Agent loop detected: ${targetId} is already in ancestor chain`)
      return { role: childRole, parent: parent.id, ancestors, depth }
    },
    attachChild(session, attribution) {
      session.append(CHILD_ENTRY, attribution)
      meta.setChild(session.id, attribution)
    },
  }
}

export { createLimits }
export type { ChildLimits }
