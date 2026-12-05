import { type Bot, botName, botRank, botRemove, bots } from '@sand/bots/contract'
import { type Layer, memory, type MemoryRef, type MemorySpace } from '@sand/memory/contract'
import { projectMemorySpace } from '@sand/project-memory/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { botMemorySpace } from './contract'

const botRef = (bot: string): MemoryRef => ({ space: botMemorySpace, id: bot })

const projectRef = (project: string): MemoryRef => ({ space: projectMemorySpace, id: project })

export default definePlugin({
  name: 'bot-memory',
  description:
    "Gives each bot a memory of its own that only it writes. A Team Lead also reads its Project Lead's memory and its projects' shared memory; a Project Lead looks after its projects' shared memory, confirming what threads save there, and threads in a project read its Project Lead's memory. Sibling Team Leads never see each other's",
  inject: { bots },
  apply(ctx) {
    const space: MemorySpace = {
      name: botMemorySpace,
      title: 'Your memory',
      about: 'Yours alone, across all your conversations.',
      of: conversation => (conversation.owner === 'bot' ? conversation.id : undefined),
      legacy(bot) {
        if (!ctx.bots.get(bot)) throw new Error(`No bot ${bot}`)
        return ctx.bots.folder(bot)
      },
    }

    const leadOf = (bot: Bot): Layer[] => {
      const lead = bot.parent === null ? undefined : ctx.bots.get(bot.parent)
      return lead ? [{ ref: botRef(lead.id), title: `${botName(lead)}, your Project Lead` }] : []
    }

    const projectsOf = (bot: Bot): Layer[] => bot.projects.map(project => ({ ref: projectRef(project), title: `the shared memory of project ${project}` }))

    const readByBot = (id: string): Layer[] => {
      const bot = ctx.bots.get(id)
      return bot ? [...leadOf(bot), ...projectsOf(bot)] : []
    }

    const leadsOf = (project: string) => ctx.bots.list().filter(bot => botRank(bot) === 'project' && bot.projects.includes(project))

    const readByProject = (project: string): Layer[] =>
      leadsOf(project).map(lead => ({ ref: botRef(lead.id), title: `${botName(lead)}, this project's lead` }))

    const keepers = (ref: MemoryRef) => (ref.space === projectMemorySpace ? leadsOf(ref.id).map(lead => botRef(lead.id)) : [])

    const readable = (ref: MemoryRef) => {
      if (ref.space === botMemorySpace) return readByBot(ref.id)
      if (ref.space === projectMemorySpace) return readByProject(ref.id)
      return []
    }

    ctx.watch(memory, found =>
      found
        ? joinDisposers(found.space(space), found.layer(readable), found.keepers(keepers), ctx.on(botRemove, bot => found.forget(botRef(bot))))
        : undefined,
    )
  },
})
