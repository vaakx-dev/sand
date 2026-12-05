import { bots } from '@sand/bots/contract'
import { sessions } from '@sand/chats/contract'
import { notify } from '@sand/devices-notify/contract'
import { ledger } from '@sand/ledger/contract'
import { messageOut } from '@sand/orchestrator/contract'
import { server } from '@sand/server/contract'
import { turns } from '@sand/turns-contract/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { z } from 'zod'
import { createAsks } from './asks'
import { botAsk, botReply } from './contract'
import { createSeal } from './envelope'
import { schema } from './schema'
import { openStore } from './store'

const MINUTE_MS = 60_000

export default definePlugin({
  name: 'bot-asks',
  description:
    'Lets bots ask each other questions and answer them, with each answer sent back to whoever asked; stamps messages passed along a chain, stops runaway chains and sends stuck ones up to the Project Lead or the user',
  inject: { ledger, bots, sessions, turns },
  config: z.object({
    per_hour: z.number().int().positive().default(6),
    expiry_minutes: z.number().positive().default(30),
  }),
  apply(ctx, config) {
    ctx.ledger.migrate('bot-asks', schema)
    const store = openStore(ctx.ledger.db)
    const asks = createAsks(ctx, {
      store,
      seal: createSeal(store.secret()),
      bots: ctx.bots,
      sessions: ctx.sessions,
      turns: ctx.turns,
      notify: () => ctx.get(notify),
      limits: { perHour: config.per_hour, expiryMs: config.expiry_minutes * MINUTE_MS },
    })
    ctx.on(messageOut, (message, from, to) => (message.kind === 'send' ? asks.pass(message, from, to) : undefined), { after: ['bots'] })
    ctx.watch(server, found => found && joinDisposers(found.handle(botAsk, (input, { actor }) => asks.ask(input, actor)), found.handle(botReply, (input, { actor }) => asks.reply(input, actor))))
  },
})
