import { botRemove, bots, jobRemove } from '@sand/bots/contract'
import { sessions } from '@sand/chats/contract'
import { type Moment, notify } from '@sand/devices-notify/contract'
import { permissions, vetCommand } from '@sand/permissions/contract'
import { schedules } from '@sand/schedules/contract'
import { server } from '@sand/server/contract'
import { shellRunner } from '@sand/shell/contract'
import { turns } from '@sand/turns-contract/contract'
import { mcpTools } from '@sand/mcp-server/contract'
import { definePlugin } from 'drydock'
import { runCheck } from './check'
import { fireRoutine } from './fire'
import { createRoutines, owner } from './routines'
import { serveRoutines } from './serve'
import { offerRoutineTools } from './tools'

export default definePlugin({
  name: 'bot-routines',
  description: 'Lets bots keep reminders and routines: each runs on a schedule, and when it is due the bot gets a turn with its instructions in its own conversation',
  inject: { schedules, turns, sessions },
  apply(ctx) {
    const routines = createRoutines(ctx.schedules)
    const lastSaid = (bot: string) => ctx.get(bots)?.get(bot)?.last?.text ?? ''
    const job = (id: string) => ctx.get(bots)?.jobs.get(id)
    const bot = (id: string) => ctx.get(bots)?.get(id)
    const teamResult = (id: string, moment: Moment) => moment.kind === 'routine' && Boolean(bot(id)?.parent)
    const tell = (id: string, moment: Moment) => {
      if (!teamResult(id, moment)) void ctx.get(notify)?.routeAttention({ owner: 'bot', id }, moment).catch(error => ctx.report(error))
    }
    const check = (id: string, command: string, signal: AbortSignal) =>
      runCheck({ runner: ctx.get(shellRunner), vetted: vetCommand(ctx.get(permissions), { owner: 'bot', id }, command) }, command, signal)
    ctx.effect(() => ctx.schedules.handle(owner, fireRoutine({ turns: ctx.turns, chat: id => ctx.sessions.open(id), bot, job, check, lastSaid, tell })))
    ctx.on(botRemove, bot => routines.forget(bot))
    ctx.on(jobRemove, found => routines.forgetJob(found))
    ctx.watch(mcpTools, found => found && offerRoutineTools(found))
    ctx.watch(server, found => {
      if (found) return serveRoutines(ctx, found, routines)
    })
  },
})
