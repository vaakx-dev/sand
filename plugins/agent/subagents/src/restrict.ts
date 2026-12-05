import type { ToolSpec } from '@sand/accounts/contract'
import type { Conversation } from '@sand/engine/contract'
import type { Act, Effect, ToolMeta } from '@sand/tools/contract'
import { stepTools } from '@sand/turns-contract/contract'
import { describeAgents } from './catalog'
import type { AgentsContext } from './context'
import type { Resolve } from './layers'
import type { Meta } from './meta'

const recursive = new Set(['agent'])

const unrestricted = new Set(['history_read', 'ask_caller', 'answer_agent'])

const FINDER_EFFECTS: ReadonlySet<Effect> = new Set(['read', 'run'])

const loaded = ({ deferred: _, ...tool }: ToolSpec): ToolSpec => tool

export const restrictContext = (ctx: AgentsContext, resolve: Resolve, meta: Meta, maxDepth: number) => {
  const allows = (tool: ToolMeta, conversation: Conversation, act?: Act) => {
    const info = meta(conversation)
    if (!info || unrestricted.has(tool.name)) return true
    const permitted = !info.tools || info.tools.includes(tool.name)
    const reachable = !(info.depth >= maxDepth && recursive.has(tool.name))
    const looking = info.role !== 'finder' || !act || FINDER_EFFECTS.has(act.effect)
    return permitted && reachable && looking
  }

  ctx.effect(() => ctx.tools.restrict(allows))

  ctx.on(
    stepTools,
    async (tools, session) => {
      const definitions = await resolve(session.cwd, session.project)
      const info = meta(session)
      const description = describeAgents([...definitions.values()])
      return tools.map(tool => (tool.name === 'agent' ? { ...tool, description } : tool)).map(tool => (info?.tools && tool.deferred ? loaded(tool) : tool))
    },
    { priority: 50 },
  )
}
