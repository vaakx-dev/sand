import { projectAsks } from '@sand/project-asks/contract'
import { projectAgents } from '@sand/projects/contract'
import { tools } from '@sand/tools/contract'
import { turns } from '@sand/turns-contract/contract'
import { definePlugin } from 'drydock'
import { offerProjectTools } from './tools'

export default definePlugin({
  name: 'project-mcp',
  description: 'Registers role-scoped coordination tools for Project Leads and Team Leads',
  inject: { tools, projectAgents, projectAsks, turns },
  apply(ctx) {
    ctx.effect(() => offerProjectTools(ctx.tools, { agents: ctx.projectAgents, asks: ctx.projectAsks, turns: ctx.turns }))
  },
})
