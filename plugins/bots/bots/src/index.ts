import { llm } from '@sand/accounts/contract'
import { sessions } from '@sand/chats/contract'
import { ledger } from '@sand/ledger/contract'
import { DEFAULT_CAPS } from '@sand/metering'
import { modelSettings } from '@sand/model/contract'
import { orchestrator } from '@sand/orchestrator/contract'
import { paths } from '@sand/paths/contract'
import { turns } from '@sand/turns-contract/contract'
import { definePlugin } from 'drydock'
import { join } from 'node:path'
import { z } from 'zod'
import { createBots } from './bots'
import { bots } from './contract'
import { schema } from './schema'
import { serveBots } from './serve'

export default definePlugin({
  name: 'bots',
  description: "Keeps each bot's profile and jobs in tables of their own, and its one ongoing chat as a session",
  inject: { paths, ledger, llm, sessions, turns, orchestrator, modelSettings },
  config: z.object({
    turns_per_hour: z.number().int().positive().default(DEFAULT_CAPS.turnsPerHour),
    turns_per_day: z.number().int().positive().default(DEFAULT_CAPS.turnsPerDay),
    tokens_per_hour: z.number().int().positive().default(DEFAULT_CAPS.tokensPerHour),
    tokens_per_day: z.number().int().positive().default(DEFAULT_CAPS.tokensPerDay),
  }),
  apply(ctx, config) {
    const root = join(ctx.paths.home, 'bots')
    ctx.ledger.migrate('bots', schema(root))
    const caps = { turnsPerHour: config.turns_per_hour, turnsPerDay: config.turns_per_day, tokensPerHour: config.tokens_per_hour, tokensPerDay: config.tokens_per_day }
    const service = createBots(ctx, {
      ledger: ctx.ledger,
      root,
      llm: ctx.llm,
      sessions: ctx.sessions,
      turns: ctx.turns,
      working: ctx.orchestrator.working,
      starterOf: ctx.orchestrator.starterOf,
      models: ctx.modelSettings,
      caps,
    })
    ctx.provide(bots, service)
    serveBots(ctx, service)
  },
})
