import { llm } from '@sand/accounts/contract'
import { sessions } from '@sand/chats/contract'
import { engine } from '@sand/engine/contract'
import { ledger } from '@sand/ledger/contract'
import { DEFAULT_CAPS } from '@sand/metering'
import { modelSettings } from '@sand/model/contract'
import { paths } from '@sand/paths/contract'
import { turns } from '@sand/turns-contract/contract'
import { definePlugin } from 'drydock'
import { join } from 'node:path'
import { z } from 'zod'
import { createAgents } from './agents'
import { agentLimits, agents } from './contract'
import { agentLayers } from './definitions'
import { createLimits } from './limits'
import { createMeta } from './meta'
import { restrictContext } from './restrict'
import { schema } from './schema'
import { serveAgents } from './serve'

export default definePlugin({
  name: 'agents',
  description: 'Unified agent registry, lifecycle, discovery, spend rollup, tool limits and wire handlers',
  inject: { paths, ledger, llm, sessions, turns, modelSettings },
  config: z.object({
    turns_per_hour: z.number().int().positive().default(DEFAULT_CAPS.turnsPerHour),
    turns_per_day: z.number().int().positive().default(DEFAULT_CAPS.turnsPerDay),
    tokens_per_hour: z.number().int().positive().default(DEFAULT_CAPS.tokensPerHour),
    tokens_per_day: z.number().int().positive().default(DEFAULT_CAPS.tokensPerDay),
    max_depth: z.number().int().min(0).default(6),
  }),
  apply(ctx, config) {
    const root = join(ctx.paths.home, 'agents')
    ctx.ledger.migrate('agents', schema)
    const caps = {
      turnsPerHour: config.turns_per_hour,
      turnsPerDay: config.turns_per_day,
      tokensPerHour: config.tokens_per_hour,
      tokensPerDay: config.tokens_per_day,
    }
    const service = createAgents(ctx, {
      ledger: ctx.ledger,
      root,
      llm: ctx.llm,
      sessions: ctx.sessions,
      turns: ctx.turns,
      models: ctx.modelSettings,
      caps,
    })
    const meta = createMeta()
    const efforts = () => ctx.llm.levels?.().map(level => level.id) ?? []
    const resolve = agentLayers(ctx, ctx.paths, efforts)
    const limits = createLimits(meta, config.max_depth, resolve)
    ctx.provide(agents, service)
    ctx.provide(agentLimits, limits)
    ctx.watch(engine, found =>
      found?.resolveAgent(conversation => {
        const agent = service.get(conversation.id)
        return agent && { role: agent.role, ...(agent.parent && { parent: agent.parent }) }
      }),
    )
    restrictContext(ctx, meta, config.max_depth)
    serveAgents(ctx, service)
  },
})
