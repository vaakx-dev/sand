import { llm } from '@sand/accounts/contract'
import { sessions } from '@sand/chats/contract'
import { ledger } from '@sand/ledger/contract'
import { DEFAULT_CAPS } from '@sand/metering'
import { modelSettings } from '@sand/model/contract'
import { paths } from '@sand/paths/contract'
import { turns } from '@sand/turns-contract/contract'
import { definePlugin } from 'drydock'
import { join } from 'node:path'
import { z } from 'zod'
import { createAgents } from './agents'
import { agents } from './contract'
import { schema } from './schema'
import { serveAgents } from './serve'

export default definePlugin({
  name: 'agents',
  description: 'Unified agent registry, lifecycle, discovery, spend rollup and wire handlers',
  inject: { paths, ledger, llm, sessions, turns, modelSettings },
  config: z.object({
    turns_per_hour: z.number().int().positive().default(DEFAULT_CAPS.turnsPerHour),
    turns_per_day: z.number().int().positive().default(DEFAULT_CAPS.turnsPerDay),
    tokens_per_hour: z.number().int().positive().default(DEFAULT_CAPS.tokensPerHour),
    tokens_per_day: z.number().int().positive().default(DEFAULT_CAPS.tokensPerDay),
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
    ctx.provide(agents, service)
    serveAgents(ctx, service)
  },
})
