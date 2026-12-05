import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { type LastRun, type Missed, systemZone, type When } from '@sand/schedules/contract'
import type { z } from 'zod'

interface ProjectRoutine {
  id: string
  agentId: string
  name: string
  instructions: string
  job?: string
  check?: string
  fresh?: boolean
  when: When
  missed: Missed
  paused: boolean
  next?: number
  last?: LastRun
}

const callers = 'any'

const agentId = schema(z => z.string().optional())

const newProjectRoutine = schema(z =>
  z.object({
    agentId: agentId(z),
    name: z.string().trim().min(1).max(60),
    instructions: z.string().trim().min(1),
    job: z.string().optional(),
    at: z.string().optional(),
    in_minutes: z.number().int().min(1).optional(),
    repeat: z.string().optional(),
    zone: z.string().optional().describe(`Default: ${systemZone()}`),
    if_missed: z.enum(['run', 'skip']).optional(),
    check: z.string().trim().min(1).optional(),
    fresh: z.boolean().optional(),
  }),
)

type NewProjectRoutine = z.output<ReturnType<typeof newProjectRoutine>>

const projectRoutinePatch = schema(z =>
  z.object({
    id: z.string().min(1),
    paused: z.boolean().optional(),
  }),
)

type ProjectRoutinePatch = z.output<ReturnType<typeof projectRoutinePatch>>

const projectRoutinesChange = wireEvent<{ agentId: string; routines: ProjectRoutine[] }>('project.routines.change')

const projectRoutinesList = request('project.routines.list', {
  input: z => z.object({ agentId: agentId(z) }),
  output: type<{ routines: ProjectRoutine[] }>(),
  callers,
})

const projectRoutineCreate = request('project.routine.create', {
  input: newProjectRoutine,
  output: type<{ routine: ProjectRoutine }>(),
  callers,
})

const projectRoutineUpdate = request('project.routine.update', {
  input: projectRoutinePatch,
  output: type<{ routine: ProjectRoutine }>(),
  callers,
})

const projectRoutineRemove = request('project.routine.remove', {
  input: z => z.object({ id: z.string().min(1) }),
  output: type<{ removed: boolean }>(),
  callers,
})

export {
  newProjectRoutine,
  projectRoutineCreate,
  projectRoutinePatch,
  projectRoutineRemove,
  projectRoutinesChange,
  projectRoutinesList,
  projectRoutineUpdate,
  type NewProjectRoutine,
  type ProjectRoutine,
  type ProjectRoutinePatch,
}
