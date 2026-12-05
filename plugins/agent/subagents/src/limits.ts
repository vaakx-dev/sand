import type { AgentLimits, AgentMeta } from '@sand/orchestrator/contract'
import type { Meta } from './meta'

const narrowed = (inherited: string[] | undefined, own: string[] | undefined) => {
  if (!inherited) return own
  return own ? own.filter(tool => inherited.includes(tool)) : inherited
}

const finds = (meta: AgentMeta | undefined) => meta?.role === 'finder'

export const createLimits = (meta: Meta, maxDepth: number): AgentLimits => ({
  child(parent, name, own) {
    const inherited = parent && meta(parent)
    const depth = (inherited?.depth ?? 0) + 1
    if (depth > maxDepth) throw new Error(`Agents can only nest ${maxDepth} levels deep`)
    const tools = narrowed(inherited?.tools, own)
    return { ...(name && { name }), depth, ...(tools && { tools }), ...(finds(inherited) && { role: 'finder' as const }) }
  },
  give: (session, limits) => void session.append('agent', limits),
  covers(caller, target) {
    const own = meta(caller)
    const theirs = meta(target)
    const allowed = own?.tools
    const tools = !allowed || Boolean(theirs?.tools?.every(tool => allowed.includes(tool)))
    return tools && (!finds(own) || finds(theirs))
  },
})
