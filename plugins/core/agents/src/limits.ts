import type { Session } from '@sand/chats/contract'
import type { AgentLimits, AgentMeta } from './contract'
import type { ResolveDefinitions } from './definitions'
import type { MetaStore } from './meta'

function narrowed(inherited: string[] | undefined, own: string[] | undefined): string[] | undefined {
  if (!inherited) return own
  return own ? own.filter(tool => inherited.includes(tool)) : inherited
}

function isFinder(meta: AgentMeta | undefined): boolean {
  return meta?.role === 'finder'
}

function createLimits(meta: MetaStore, maxDepth: number, resolve: ResolveDefinitions): AgentLimits {
  return {
    child(parent, name, own) {
      const inherited = parent && meta(parent)
      const depth = (inherited?.depth ?? 0) + 1
      if (depth > maxDepth) throw new Error(`Agents can only nest ${maxDepth} levels deep`)
      const tools = narrowed(inherited?.tools, own)
      return { ...(name && { name }), depth, ...(tools && { tools }), ...(isFinder(inherited) && { role: 'finder' as const }) }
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
      return tools && (!isFinder(own) || isFinder(theirs))
    },
    meta: conversation => meta(conversation),
    async rolePrompt(session: Pick<Session, 'cwd' | 'project'>, name: string) {
      return (await resolve(session.cwd, session.project)).get(name)?.prompt
    },
  }
}

export { createLimits }
