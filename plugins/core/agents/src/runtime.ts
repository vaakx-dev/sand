import { llm } from '@sand/accounts/contract'
import { sessions } from '@sand/chats/contract'
import { turns } from '@sand/engine/contract'
import { ledger } from '@sand/ledger/contract'
import { modelSettings } from '@sand/model/contract'
import { paths } from '@sand/paths/contract'
import { definePlugin } from 'drydock'
import { join } from 'node:path'
import { z } from 'zod'
import { createAgents } from './agents'
import { agentLimits, agents } from './contract'
import { agentLayers } from './definitions'
import { createLimits } from './limits'
import { createMeta } from './meta'
import { restrictContext } from './restrict'
import { migrateAgents } from './schema'
import { serveAgents } from './serve'

const optionalCap = z.number().int().min(0).nullable().optional()

const normalizeCap = (value: number | null | undefined): number | null => (value && value > 0 ? value : null)

export default definePlugin({
  name: 'agents',
  description: 'Unified agent registry, lifecycle, discovery, spend rollup, tool limits and wire handlers',
  inject: { paths, ledger, llm, sessions, turns, modelSettings },
  config: z.object({
    turns_per_hour: optionalCap,
    turns_per_day: optionalCap,
    tokens_per_hour: optionalCap,
    tokens_per_day: optionalCap,
    max_depth: z.number().int().min(0).default(6),
  }),
  async apply(ctx, config) {
    const root = join(ctx.paths.home, 'agents')
    migrateAgents(ctx.ledger, root)
    const caps = {
      turnsPerHour: normalizeCap(config.turns_per_hour),
      turnsPerDay: normalizeCap(config.turns_per_day),
      tokensPerHour: normalizeCap(config.tokens_per_hour),
      tokensPerDay: normalizeCap(config.tokens_per_day),
    }
    const service = await createAgents(ctx, {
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
    ctx.effect(() =>
      ctx.turns.resolveAgent(conversation => {
        const agent = service.get(conversation.id)
        return agent && { role: agent.role, ...(agent.parent && { parent: agent.parent }) }
      }),
    )
    restrictContext(ctx, meta, config.max_depth)
    serveAgents(ctx, service)
  },
})
