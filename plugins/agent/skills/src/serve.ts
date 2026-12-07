import { type Conversation, engine } from '@sand/engine/contract'
import { server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import type { Context } from 'drydock'
import { helloSkills, skillsList, type Skill, type Skills, type SkillSummary } from './contract'

const summaries = (list: Skill[]): SkillSummary[] => list.map(({ name, description }) => ({ name, description }))

export const serveSkills = (ctx: Context, skills: Skills, global: () => Skill[], skillsOf: (conversation: Conversation) => Promise<Skill[]>) =>
  ctx.watch(server, found =>
    found
      ? joinDisposers(
          found.hello(helloSkills, () => summaries(global())),
          found.handle(skillsList, async input => {
            const id = input.session ?? input.bot
            const conversation = id ? ctx.get(engine)?.open(id) : undefined
            return summaries(await (conversation ? skillsOf(conversation) : skills.list(input.cwd)))
          }),
        )
      : undefined,
  )
