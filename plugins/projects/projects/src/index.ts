import { llm } from '@sand/accounts/contract'
import { sessions } from '@sand/chats/contract'
import { ledger } from '@sand/ledger/contract'
import { DEFAULT_CAPS } from '@sand/metering'
import { modelSettings } from '@sand/model/contract'
import { messageOut, orchestrator, reachRefusal, startRefusal } from '@sand/orchestrator/contract'
import { paths } from '@sand/paths/contract'
import { projectFiles } from '@sand/project/contract'
import { server } from '@sand/server/contract'
import { tools } from '@sand/tools/contract'
import { turns } from '@sand/turns-contract/contract'
import { definePlugin } from 'drydock'
import { z } from 'zod'
import { projectAgents, projectAgentsChange, projectJobsChange } from './contract'
import { registerHierarchy } from './hierarchy'
import { migrateBotsToProjects } from './migrate'
import { registerPolicies } from './policy'
import { createReach } from './reach'
import { schema } from './schema'
import { serveProjects } from './serve'
import { createProjectAgents } from './service'

export default definePlugin({
  name: 'projects',
  description: 'Project agent hierarchy: auto-ready Project Lead, Team Leads, role-based tool policies, tree-only reach and rolled-up metering',
  inject: { paths, ledger, llm, sessions, turns, orchestrator, modelSettings, tools },
  config: z.object({
    turns_per_hour: z.number().int().positive().default(DEFAULT_CAPS.turnsPerHour),
    turns_per_day: z.number().int().positive().default(DEFAULT_CAPS.turnsPerDay),
    tokens_per_hour: z.number().int().positive().default(DEFAULT_CAPS.tokensPerHour),
    tokens_per_day: z.number().int().positive().default(DEFAULT_CAPS.tokensPerDay),
  }),
  apply(ctx, config) {
    ctx.ledger.migrate('projects', schema)
    migrateBotsToProjects(ctx.ledger, ctx.paths.home)

    const caps = {
      turnsPerHour: config.turns_per_hour,
      turnsPerDay: config.turns_per_day,
      tokensPerHour: config.tokens_per_hour,
      tokensPerDay: config.tokens_per_day,
    }

    const service = createProjectAgents(ctx, {
      ledger: ctx.ledger,
      home: ctx.paths.home,
      llm: ctx.llm,
      sessions: ctx.sessions,
      turns: ctx.turns,
      models: ctx.modelSettings,
      orchestrator: ctx.orchestrator,
      projectFiles: () => ctx.get(projectFiles),
      caps,
      onAgentsChange: projectId => ctx.get(server)?.broadcast(projectAgentsChange, { projectId }),
      onJobsChange: agentId => ctx.get(server)?.broadcast(projectJobsChange, { agentId }),
    })

    ctx.provide(projectAgents, service)
    ctx.effect(() => registerPolicies(ctx.tools, service))
    ctx.effect(() => registerHierarchy(ctx.orchestrator, service))

    const reach = createReach(service, () => ctx.orchestrator)
    ctx.on(startRefusal, reach.startRefusal)
    ctx.on(reachRefusal, reach.reachRefusal)
    ctx.on(messageOut, reach.outgoing)

    serveProjects(ctx, service)
  },
})
