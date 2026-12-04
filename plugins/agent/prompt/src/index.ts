import type { Conversation } from '@sand/engine/contract'
import { paths } from '@sand/paths/contract'
import { tools } from '@sand/tools/contract'
import { definePlugin } from 'drydock'
import { join } from 'node:path'
import { z } from 'zod'
import { context, promptBase, promptSections } from './contract'
import { environment, projectInstructions } from './instructions'

const sharedFile = Bun.file(join(import.meta.dir, 'shared.md')).text()
const threadIntro = "You are sand, an agent with full access to the user's machine."

export default definePlugin({
  name: 'prompt',
  inject: { paths, tools },
  config: z.object({ instructions: z.string().optional() }),
  apply(ctx, config) {
    const shared = async (conversation: Conversation) => [(await sharedFile).trimEnd(), ...(await ctx.waterfall(promptSections, [], conversation))]
    ctx.provide(context, {
      async system(session, model) {
        const base = await ctx.waterfall(promptBase, [threadIntro, ...(await shared(session))], session)
        const project = await projectInstructions(ctx.paths.projectFolder(session.cwd, session.project))
        const additional = config.instructions && `# Additional instructions\n\n${config.instructions}`
        return [...base, project && `# Project instructions\n\n${project}`, environment(session.cwd, ctx.tools.notes(session), model), additional].filter(Boolean).join('\n\n')
      },
      tools: (session, messages) => ctx.tools.specs(messages, session),
    })
  },
})
