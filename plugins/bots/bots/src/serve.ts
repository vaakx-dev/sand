import { sessions } from '@sand/chats/contract'
import { notify } from '@sand/devices-notify/contract'
import type { Caller, InputOf } from '@sand/host-hub/contract'
import { server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import type { Context } from 'drydock'
import { editProblem } from './access'
import {
  botChange,
  botChangeWire,
  botCreate,
  botDelete,
  botFolderChange,
  botFolderChangeWire,
  botFolderCreate,
  botFolderDelete,
  botFolderRemove,
  botFolderRemoveWire,
  botFolderRename,
  botList,
  botMove,
  type BotPatch,
  botRank,
  botRemove,
  botRemoveWire,
  type Bots,
  botUpdate,
  type Changer,
  helloBotFolders,
  helloBots,
  jobCreate,
  jobDelete,
  jobReport,
  jobUpdate,
  type NewBot,
  type QuestionTo,
} from './contract'

export const serveBots = (ctx: Context, service: Bots) => {
  const changerOf = ({ kind, actor }: Caller): Changer => {
    if (actor?.owner === 'bot') return { kind: 'bot', id: actor.id, label: service.get(actor.id)?.name || 'a bot' }
    if (actor) return { kind: 'thread', id: actor.id, label: ctx.get(sessions)?.open(actor.id)?.title || 'a thread' }
    return kind === 'agent' ? { kind: 'agent' } : { kind: 'user' }
  }

  const botOf = (bot: string | undefined, { actor }: Caller) => {
    const id = bot ?? (actor?.owner === 'bot' ? actor.id : undefined)
    if (!id) throw new Error('Name the bot')
    return id
  }

  const refuse = (problem: string | undefined) => {
    if (problem) throw new Error(problem)
  }

  const create = (spec: NewBot, { actor }: Caller) => {
    const acting = service.acting(actor)
    const parent = spec.parent === undefined && acting && botRank(acting) === 'project' ? acting.id : (spec.parent ?? null)
    refuse(editProblem(acting, { parent, projects: spec.projects ?? [] }))
    return service.create({ ...spec, parent })
  }

  const editingBot = (id: string, { actor }: Caller, { parent, projects }: BotPatch = {}) => {
    const bot = service.get(id)
    if (bot) refuse(editProblem(service.acting(actor), { id, parent: parent === undefined ? bot.parent : parent, projects: projects ?? bot.projects }, bot))
    return id
  }

  const jobOwner = (job: string, { actor }: Caller) => {
    const owner = service.jobs.get(job)?.bot
    if (owner) service.guard(actor, owner)
    return owner
  }

  const questionTo = (bot: string | undefined): QuestionTo => (bot && service.get(bot)?.parent ? 'lead' : 'user')

  const report = async ({ job, ...run }: InputOf<typeof jobReport>, caller: Caller) => {
    const owner = jobOwner(job, caller)
    const to = questionTo(owner)
    const reported = service.jobs.report(job, run, to)
    if (owner && to === 'lead' && run.question) await ctx.get(notify)?.routeAttention({ owner: 'bot', id: owner }, { kind: 'needs', title: reported.title, text: run.question })
    return reported
  }

  return ctx.watch(server, found => {
    if (!found) return
    return joinDisposers(
      found.hello(helloBots, () => service.list()),
      found.hello(helloBotFolders, () => service.folders.list()),
      found.handle(botList, () => service.list()),
      found.handle(botCreate, create),
      found.handle(botUpdate, ({ bot, patch }, caller) => service.update(editingBot(botOf(bot, caller), caller, patch), patch, changerOf(caller))),
      found.handle(botDelete, ({ bot }, caller) => service.remove(editingBot(bot, caller))),
      found.handle(botMove, ({ bot, folder }, caller) => service.move(editingBot(bot, caller), folder)),
      found.handle(botFolderCreate, ({ name }) => service.folders.create(name)),
      found.handle(botFolderRename, ({ folder, name }) => service.folders.rename(folder, name)),
      found.handle(botFolderDelete, ({ folder }) => service.folders.remove(folder)),
      found.handle(jobCreate, ({ bot, ...spec }, caller) => {
        const owner = botOf(bot, caller)
        service.guard(caller.actor, owner)
        return service.jobs.create(owner, spec)
      }),
      found.handle(jobUpdate, ({ job, patch }, caller) => {
        jobOwner(job, caller)
        return service.jobs.update(job, patch)
      }),
      found.handle(jobDelete, ({ job }, caller) => {
        jobOwner(job, caller)
        return service.jobs.remove(job)
      }),
      found.handle(jobReport, report),
      ctx.on(botChange, bot => found.broadcast(botChangeWire, bot)),
      ctx.on(botRemove, id => found.broadcast(botRemoveWire, id)),
      ctx.on(botFolderChange, folder => found.broadcast(botFolderChangeWire, folder)),
      ctx.on(botFolderRemove, id => found.broadcast(botFolderRemoveWire, id)),
    )
  })
}
