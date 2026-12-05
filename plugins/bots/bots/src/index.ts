import { llm } from '@sand/accounts/contract'
import { sessions } from '@sand/chats/contract'
import { ledger } from '@sand/ledger/contract'
import { modelSettings } from '@sand/model/contract'
import { messageOut, orchestrator, reachRefusal, startRefusal } from '@sand/orchestrator/contract'
import { paths } from '@sand/paths/contract'
import { turns } from '@sand/turns-contract/contract'
import { definePlugin } from 'drydock'
import { join } from 'node:path'
import { z } from 'zod'
import { startProblem } from './access'
import { createBots } from './bots'
import { bots } from './contract'
import { createReach } from './reach'
import { schema } from './schema'
import { serveBots } from './serve'

export default definePlugin({
  name: 'bots',
  description: "Keeps each bot's profile and jobs in tables of their own, and its one ongoing chat as a session; bots message only the bots their place in a team allows",
  inject: { paths, ledger, llm, sessions, turns, orchestrator, modelSettings },
  config: z.object({
    turns_per_hour: z.number().int().positive().default(300),
    turns_per_day: z.number().int().positive().default(3_000),
    tokens_per_hour: z.number().int().positive().default(100_000_000),
    tokens_per_day: z.number().int().positive().default(1_000_000_000),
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
    const reach = createReach(service, ctx.orchestrator.starterOf)
    ctx.on(messageOut, reach.outgoing)
    ctx.on(reachRefusal, reach.refusal)
    ctx.on(startRefusal, from => startProblem(service.acting(from)))
  },
})
