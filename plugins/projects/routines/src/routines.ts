import type { Missed, Schedule, Schedules, When } from '@sand/schedules/contract'
import { z } from 'zod'
import type { ProjectRoutine, ProjectRoutinePatch } from './contract'

const OWNER = 'project-routines'

const contentSchema = z.object({
  name: z.string(),
  instructions: z.string(),
  job: z.string().optional(),
  check: z.string().optional(),
  fresh: z.boolean().optional(),
})

interface RoutineSpec {
  name: string
  instructions: string
  job?: string
  check?: string
  fresh?: boolean
  when: When
  missed?: Missed
}

const routineOf = (schedule: Schedule): ProjectRoutine => {
  const { id, subject, when, missed, paused, next, last } = schedule
  return {
    id,
    agentId: subject,
    ...contentSchema.parse(schedule.data),
    when,
    missed,
    paused,
    ...(next !== undefined && { next }),
    ...(last && { last }),
  }
}

const createProjectRoutines = (schedules: Schedules) => {
  const known = (id: string) => {
    const schedule = schedules.get(id)
    if (schedule?.owner !== OWNER) throw new Error(`No project routine ${id}`)
    return schedule
  }

  return {
    list: (agentId?: string) => schedules.list(OWNER, agentId).map(routineOf),
    create: (agentId: string, { name, instructions, job, check, fresh, ...timing }: RoutineSpec) =>
      routineOf(
        schedules.create({
          owner: OWNER,
          subject: agentId,
          ...timing,
          data: { name, instructions, ...(job && { job }), ...(check && { check }), ...(fresh && { fresh }) },
        }),
      ),
    update: (id: string, { paused }: Omit<ProjectRoutinePatch, 'id'>) => {
      const existing = known(id)
      if (paused !== undefined) return routineOf(schedules.pause(existing.id, paused))
      return routineOf(existing)
    },
    remove: (id: string) => schedules.remove(known(id).id),
    forget(agentId: string) {
      for (const schedule of schedules.list(OWNER, agentId)) schedules.remove(schedule.id)
    },
  }
}

type ProjectRoutines = ReturnType<typeof createProjectRoutines>

export { createProjectRoutines, OWNER, routineOf, type ProjectRoutines, type RoutineSpec }
