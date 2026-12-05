import { bots, checkJob, seeProblem } from '@sand/bots/contract'
import type { Caller } from '@sand/host-hub/contract'
import type { Schedule } from '@sand/schedules/contract'
import { scheduleChange, scheduleRemove } from '@sand/schedules/contract'
import type { Server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import type { Context } from 'drydock'
import { type NewRoutine, routineCreate, routineDelete, routineList, routinePause, routineRetry, routinesChangeWire } from './contract'
import { owner, type Routines } from './routines'
import { whenOf } from './time'

const callerBot = ({ actor }: Caller) => (actor?.owner === 'bot' ? actor.id : undefined)

export const serveRoutines = (ctx: Context, server: Server, routines: Routines) => {
  const announce = (schedule: Schedule) => {
    if (schedule.owner === owner) server.broadcast(routinesChangeWire, [schedule.subject, routines.list(schedule.subject)])
  }

  const roster = () => {
    const found = ctx.get(bots)
    if (!found) throw new Error('Bots are not loaded')
    return found
  }

  const botOf = (bot: string | undefined, caller: Caller) => {
    const id = bot ?? callerBot(caller)
    if (!id) throw new Error('Name the bot')
    if (!roster().get(id)) throw new Error(`No bot ${id}`)
    return id
  }

  const guard = (bot: string, { actor }: Caller) => roster().guard(actor, bot)

  const seeing = ({ actor }: Caller) => {
    const found = roster()
    const by = found.acting(actor)
    return (bot: string) => {
      const target = found.get(bot)
      return target ? seeProblem(by, target) : undefined
    }
  }

  const list = (bot: string | undefined, caller: Caller) => {
    const problem = seeing(caller)
    const subject = bot ?? callerBot(caller)
    const refused = subject && problem(subject)
    if (refused) throw new Error(refused)
    return routines.list(subject).filter(routine => !problem(routine.bot))
  }

  const guarded = (routine: string, caller: Caller) => {
    const bot = routines.list().find(found => found.id === routine)?.bot
    if (bot) guard(bot, caller)
    return routine
  }

  const create = ({ bot, name, instructions, job, check, fresh, if_missed, ...timing }: NewRoutine, caller: Caller) => {
    const subject = botOf(bot, caller)
    guard(subject, caller)
    checkJob(ctx.get(bots), job, subject)
    return routines.create(subject, { name, instructions, job, check, fresh, when: whenOf(timing), missed: if_missed })
  }

  return joinDisposers(
    server.handle(routineList, ({ bot }, caller) => list(bot, caller)),
    server.handle(routineCreate, create),
    server.handle(routinePause, ({ routine, paused }, caller) => routines.pause(guarded(routine, caller), paused)),
    server.handle(routineRetry, ({ routine }, caller) => routines.retry(guarded(routine, caller))),
    server.handle(routineDelete, ({ routine }, caller) => routines.remove(guarded(routine, caller))),
    ctx.on(scheduleChange, announce),
    ctx.on(scheduleRemove, announce),
  )
}
