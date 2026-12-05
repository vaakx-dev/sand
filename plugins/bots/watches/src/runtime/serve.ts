import { checkJob, messageProblem, seeProblem } from '@sand/bots/contract'
import type { Actor } from '@sand/host-hub/contract'
import { failure } from '@sand/orchestrator/contract'
import type { Server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import { type Watch, watchChange, watchRemove } from '@sand/watches/contract'
import { z } from 'zod'
import { type BotWatchKind, botWatchCreate, botWatchesChangeWire, botWatchKinds, botWatchList, botWatchRemove } from '../contract'
import type { BotWatchesContext } from './context'
import { checkLoop, paceOf } from './loop'
import { botWatchOf, filterOf, owner } from './view'

const SELF_WATCH = "A bot can't watch its own state: each wake would change it and wake it again"

const callerBot = (actor: Actor | undefined) => (actor?.owner === 'bot' ? actor.id : undefined)

export const serveWatches = (ctx: BotWatchesContext, server: Server) => {
  const listed = (bot?: string) => {
    const kinds = ctx.watches.kinds()
    return ctx.watches.list(owner, bot).map(watch => botWatchOf(watch, kinds))
  }

  const seeing = (actor: Actor | undefined) => {
    const by = ctx.bots.acting(actor)
    return (bot: string) => {
      const target = ctx.bots.get(bot)
      return target ? seeProblem(by, target) : undefined
    }
  }

  const listedFor = (bot: string | undefined, actor: Actor | undefined) => {
    const problem = seeing(actor)
    const subject = bot ?? callerBot(actor)
    const refused = subject && problem(subject)
    if (refused) throw failure('denied', refused)
    return listed(subject).filter(watch => !problem(watch.bot))
  }

  const checkBotState = (kind: string, input: Record<string, unknown>, subject: string) => {
    if (kind !== 'bot-state') return
    if (input.bot === subject) throw failure('invalid_request', SELF_WATCH)
    const problem = typeof input.bot === 'string' && messageProblem(ctx.bots.get(subject), ctx.bots.get(input.bot))
    if (problem) throw failure('denied', problem)
  }

  const announce = (watch: Watch) => {
    if (watch.owner === owner) server.broadcast(botWatchesChangeWire, [watch.subject, listed(watch.subject)])
  }

  const botOf = (bot: string | undefined, actor: Actor | undefined) => {
    const id = bot ?? callerBot(actor)
    if (!id) throw failure('invalid_request', 'Name the bot')
    if (!ctx.bots.get(id)) throw failure('not_found', `No bot ${id}`)
    return id
  }

  const remove = (id: string, actor: Actor | undefined) => {
    const watch = ctx.watches.get(id)
    if (watch?.owner !== owner) throw failure('not_found', `No watch ${id}`)
    ctx.bots.guard(actor, watch.subject)
    return ctx.watches.remove(id)
  }

  const kindsOf = (): BotWatchKind[] =>
    ctx.watches.kinds().map(({ name, label, description, input }) => ({ kind: name, label, description, input: z.toJSONSchema(input, { io: 'input' }) }))

  return joinDisposers(
    server.handle(botWatchList, ({ bot }, { actor }) => listedFor(bot, actor)),
    server.handle(botWatchCreate, async ({ bot, label, instructions, job, kind, input, fresh, ...options }, { actor }) => {
      const subject = botOf(bot, actor)
      ctx.bots.guard(actor, subject)
      checkJob(ctx.bots, job, subject)
      checkBotState(kind, input, subject)
      checkLoop(ctx.watches, { subject, kind, input })
      const data = { instructions, ...(job && { job }), ...(fresh && { fresh }) }
      const watch = await ctx.watches.create({ owner, subject, kind, input, label, data, filter: filterOf(options), pace: paceOf(kind, options) })
      return botWatchOf(watch, ctx.watches.kinds())
    }),
    server.handle(botWatchRemove, ({ watch }, { actor }) => remove(watch, actor)),
    server.handle(botWatchKinds, kindsOf),
    ctx.on(watchChange, announce),
    ctx.on(watchRemove, announce),
  )
}
