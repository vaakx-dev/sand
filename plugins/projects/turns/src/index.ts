import { turnHold } from '@sand/engine/contract'
import { orchestrator } from '@sand/orchestrator/contract'
import { projectAgents } from '@sand/projects/contract'
import { promptBase } from '@sand/prompt/contract'
import { stepPrepare } from '@sand/provider-threads/contract'
import { definePlugin } from 'drydock'
import { projectBrief } from './brief'
import { projectOwner } from './owner'

export default definePlugin({
  name: 'project-turns',
  description: 'Registers turn holds and role-specific prompts for Project Leads and Team Leads',
  inject: { projectAgents },
  apply(ctx) {
    const brief = projectBrief(ctx.projectAgents)

    ctx.on(promptBase, (parts, session) => brief.base(parts, session))
    ctx.on(stepPrepare, async (_request, conversation) => (conversation.owner === 'project' && brief.stale(conversation.id)) || undefined)
    ctx.on(turnHold, conversation => (conversation.owner === 'project' && ctx.projectAgents.held(conversation.id) ? true : undefined))
    ctx.watch(orchestrator, found => found?.owner('project', projectOwner(ctx.projectAgents)))
  },
})
