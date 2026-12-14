import type { ToolSpec } from '@sand/accounts/contract'
import { stepTools, type Conversation } from '@sand/engine/contract'
import { tools, type Act, type Effect, type ToolMeta } from '@sand/tools/contract'
import type { Context } from 'drydock'
import type { MetaStore } from './meta'

const RECURSIVE_TOOLS = new Set([
  'agent',
  'agent_search',
  'agent_get',
  'agent_create',
  'agent_send',
  'agent_update',
  'agent_wait',
  'agent_stop',
  'agent_delete',
])
const UNRESTRICTED_TOOLS = new Set(['history_read'])
const FINDER_EFFECTS: ReadonlySet<Effect> = new Set(['read', 'run'])

function loaded({ deferred: _, ...tool }: ToolSpec): ToolSpec {
  return tool
}

function restrictContext(ctx: Context, meta: MetaStore, maxDepth: number) {
  const allows = (tool: ToolMeta, conversation: Conversation, act?: Act) => {
    const info = meta(conversation)
    if (!info || UNRESTRICTED_TOOLS.has(tool.name)) return true
    const permitted = !info.tools || info.tools.includes(tool.name)
    const reachable = !(info.depth >= maxDepth && RECURSIVE_TOOLS.has(tool.name))
    const looking = info.role !== 'finder' || !act || FINDER_EFFECTS.has(act.effect)
    return permitted && reachable && looking
  }

  ctx.watch(tools, found => found?.restrict(allows))

  ctx.on(
    stepTools,
    (specs, session) => {
      const info = meta(session)
      if (!info?.tools) return specs
      return specs.map(tool => (tool.deferred ? loaded(tool) : tool))
    },
    { priority: 50 },
  )
}

export { restrictContext }
