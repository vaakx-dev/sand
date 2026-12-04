import { agents, type Agents } from '@sand/agents/contract'
import type { Session } from '@sand/chats/contract'
import type { Conversation } from '@sand/engine/contract'
import { paths } from '@sand/paths/contract'
import { tools } from '@sand/tools/contract'
import { definePlugin } from 'drydock'
import { join } from 'node:path'
import { z } from 'zod'
import { context, promptBase, promptSections } from './contract'
import { environment, projectInstructions } from './instructions'
import { roleFromSession, roleIntro } from './roles'

const SHARED_FILE = Bun.file(join(import.meta.dir, 'shared.md')).text()

function introFor(session: Session, registry: Agents | undefined): string {
  const agent = registry?.get(session.id)
  const role = agent?.role ?? roleFromSession(session)
  return roleIntro(role, { name: agent?.name })
}

export default definePlugin({
  name: 'prompt',
  inject: { paths, tools },
  config: z.object({ instructions: z.string().optional() }),
  apply(ctx, config) {
    let registry: Agents | undefined
    ctx.watch(agents, found => {
      registry = found
    })

    const shared = async (conversation: Conversation) => [(await SHARED_FILE).trimEnd(), ...(await ctx.waterfall(promptSections, [], conversation))]
    ctx.provide(context, {
      async system(session, model) {
        const intro = introFor(session, registry)
        const base = await ctx.waterfall(promptBase, [intro, ...(await shared(session))], session)
        const project = await projectInstructions(ctx.paths.projectFolder(session.cwd, session.project))
        const additional = config.instructions && `# Additional instructions\n\n${config.instructions}`
        return [...base, project && `# Project instructions\n\n${project}`, environment(session.cwd, ctx.tools.notes(session), model), additional].filter(Boolean).join('\n\n')
      },
      tools: (session, messages) => ctx.tools.specs(messages, session),
    })
  },
})
