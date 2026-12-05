import { sessions } from '@sand/chats/contract'
import { ledger } from '@sand/ledger/contract'
import { projectAgents } from '@sand/projects/contract'
import { server } from '@sand/server/contract'
import { turns } from '@sand/turns-contract/contract'
import { watches } from '@sand/watches/contract'
import { definePlugin } from 'drydock'
import { schema } from './schema'
import { serveProjectWatches } from './serve'
import { openPauseStore } from './state'
import { OWNER } from './view'
import { wakeProjectAgent } from './wake'

export default definePlugin({
  name: 'project-watches',
  description: 'Project-scoped watches for Project Leads and Team Leads backed by @sand/watches',
  inject: { ledger, watches, turns, sessions, projectAgents },
  apply(ctx) {
    ctx.ledger.migrate('project-watches', schema)
    const pauses = openPauseStore(ctx.ledger.db)

    ctx.effect(() =>
      ctx.watches.handle(
        OWNER,
        wakeProjectAgent({
          turns: ctx.turns,
          agents: ctx.projectAgents,
          chat: agentId => ctx.sessions.open(agentId),
          paused: id => pauses.paused(id),
        }),
      ),
    )

    ctx.watch(server, found => found && serveProjectWatches(ctx, found, ctx.projectAgents, ctx.watches, pauses))
  },
})
