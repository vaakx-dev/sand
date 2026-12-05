import { sessions } from '@sand/chats/contract'
import { notify } from '@sand/devices-notify/contract'
import { ledger } from '@sand/ledger/contract'
import { messageOut, orchestrator } from '@sand/orchestrator/contract'
import { projectAgents } from '@sand/projects/contract'
import { server } from '@sand/server/contract'
import { turns } from '@sand/turns-contract/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { z } from 'zod'
import { createAsks } from './asks'
import { projectAsk, projectAsks, projectReply } from './contract'
import { createSeal } from './envelope'
import { schema } from './schema'
import { openStore } from './store'

const MINUTE_MS = 60_000

export default definePlugin({
  name: 'project-asks',
  description: 'Tree-bounded Q&A between Project Leads and Team Leads with hop/rate guards, escalation, and turn billing',
  inject: { ledger, projectAgents, sessions, turns },
  config: z.object({
    per_hour: z.number().int().positive().default(6),
    expiry_minutes: z.number().positive().default(30),
  }),
  apply(ctx, config) {
    ctx.ledger.migrate('project-asks', schema)
    const store = openStore(ctx.ledger.db)
    const asks = createAsks(ctx, {
      store,
      seal: createSeal(store.secret()),
      agents: ctx.projectAgents,
      sessions: ctx.sessions,
      turns: ctx.turns,
      orchestrator: () => ctx.get(orchestrator),
      notify: () => ctx.get(notify),
      limits: { perHour: config.per_hour, expiryMs: config.expiry_minutes * MINUTE_MS },
    })
    ctx.provide(projectAsks, { ask: asks.ask, reply: asks.reply })
    ctx.on(messageOut, (message, from, to) => (message.kind === 'send' ? asks.pass(message, from, to) : undefined))
    ctx.watch(
      server,
      found =>
        found &&
        joinDisposers(
          found.handle(projectAsk, (input, { actor }) => asks.ask(input, actor)),
          found.handle(projectReply, (input, { actor }) => asks.reply(input, actor)),
        ),
    )
  },
})
