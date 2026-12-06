import { llm } from '@sand/accounts/contract'
import { engine } from '@sand/engine/contract'
import { agentLimits } from '@sand/orchestrator/contract'
import { definePlugin } from 'drydock'
import { z } from 'zod'
import { inject } from './context'
import { spendTracker } from './contract'
import { agentLayers } from './layers'
import { createLimits } from './limits'
import { createMeta } from './meta'
import { restrictContext } from './restrict'
import { createSpendTracker } from './spend'
import { agentPrompt } from './system'

export default definePlugin({
  name: 'subagents',
  description: 'Subagents: agent definitions from ~/.sand/agents and .sand/agents and tool limits',
  inject,
  config: z.object({
    max_depth: z.number().int().min(0).default(6),
  }),
  apply(ctx, config) {
    const meta = createMeta()
    const efforts = () => ctx.get(llm)?.levels?.().map(level => level.id) ?? []
    const resolve = agentLayers(ctx, efforts)
    const limits = createLimits(meta, config.max_depth)
    const spend = createSpendTracker(ctx, meta)
    ctx.provide(agentLimits, limits)
    ctx.provide(spendTracker, spend)
    ctx.watch(engine, found =>
      found?.resolveAgent(conversation => {
        const child = meta.child(conversation)
        if (!child) return undefined
        return { role: child.role, parent: child.parent, depth: child.depth, ancestors: child.ancestors }
      }),
    )
    restrictContext(ctx, resolve, meta, config.max_depth)
    agentPrompt(ctx, resolve, meta)
  },
})
