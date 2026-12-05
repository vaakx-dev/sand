import type { Caller } from '@sand/host-hub/contract'
import type { ProjectAgents } from '@sand/projects/contract'
import { type Schedule, scheduleChange, scheduleRemove } from '@sand/schedules/contract'
import type { Server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import type { Context } from 'drydock'
import {
  type NewProjectRoutine,
  projectRoutineCreate,
  projectRoutineRemove,
  projectRoutinesChange,
  projectRoutinesList,
  projectRoutineUpdate,
} from './contract'
import { OWNER, type ProjectRoutines } from './routines'
import { whenOf } from './time'

const callerAgent = ({ actor }: Caller) => (actor?.owner === 'project' ? actor.id : undefined)

const serveProjectRoutines = (ctx: Context, server: Server, agents: ProjectAgents, routines: ProjectRoutines) => {
  const announce = (schedule: Schedule) => {
    if (schedule.owner === OWNER) server.broadcast(projectRoutinesChange, { agentId: schedule.subject, routines: routines.list(schedule.subject) })
  }

  const agentOf = (agentId: string | undefined, caller: Caller) => {
    const id = agentId ?? callerAgent(caller)
    if (!id) throw new Error('Specify agentId')
    if (!agents.get(id)) throw new Error(`No project agent ${id}`)
    return id
  }

  const checkJob = (agentId: string, jobId: string | undefined) => {
    if (!jobId) return
    if (!agents.jobs(agentId).some(job => job.id === jobId)) throw new Error(`No job ${jobId} for project agent ${agentId}`)
  }

  const create = ({ agentId, name, instructions, job, check, fresh, if_missed, ...timing }: NewProjectRoutine, caller: Caller) => {
    const subject = agentOf(agentId, caller)
    checkJob(subject, job)
    const routine = routines.create(subject, { name, instructions, job, check, fresh, when: whenOf(timing), missed: if_missed })
    return { routine }
  }

  return joinDisposers(
    server.handle(projectRoutinesList, ({ agentId }, caller) => ({ routines: routines.list(agentId ?? callerAgent(caller)) })),
    server.handle(projectRoutineCreate, create),
    server.handle(projectRoutineUpdate, ({ id, paused }) => ({ routine: routines.update(id, { paused }) })),
    server.handle(projectRoutineRemove, ({ id }) => ({ removed: routines.remove(id) })),
    ctx.on(scheduleChange, announce),
    ctx.on(scheduleRemove, announce),
  )
}

export { serveProjectRoutines }
