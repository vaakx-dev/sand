import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { checkPattern, type Filter, type Pace } from '@sand/watches/contract'
import type { z } from 'zod'

interface ProjectWatch {
  id: string
  agentId: string
  label: string
  kind: string
  kindLabel: string
  target: string
  instructions: string
  job?: string
  filter?: Filter
  pace?: Pace
  fresh?: boolean
  paused: boolean
  info?: Record<string, string>
  created: number
  changed?: number
  error?: string
}

const callers = 'any'
const agentId = schema(z => z.string().optional())
const pattern = schema(z => z.string().min(1).superRefine(checkPattern))

const projectWatchOptions = schema(z =>
  z.object({
    include: pattern(z).optional(),
    exclude: pattern(z).optional(),
    cooldown_minutes: z.number().int().positive().optional(),
    max_wakes_per_hour: z.number().int().positive().optional(),
    fresh: z.boolean().optional(),
  }),
)

type ProjectWatchOptions = z.output<ReturnType<typeof projectWatchOptions>>

const projectWatchesChange = wireEvent<{ agentId: string; watches: ProjectWatch[] }>('project.watches.change')

const projectWatchesList = request('project.watches.list', {
  input: z => z.object({ agentId: agentId(z) }),
  output: type<{ watches: ProjectWatch[] }>(),
  callers,
})

const projectWatchCreate = request('project.watch.create', {
  input: z =>
    projectWatchOptions(z).extend({
      agentId: agentId(z),
      label: z.string().trim().min(1).max(60),
      instructions: z.string().trim().min(1),
      job: z.string().optional(),
      kind: z.string().min(1),
      input: z.record(z.string(), z.unknown()),
    }),
  output: type<{ watch: ProjectWatch }>(),
  callers,
})

const projectWatchUpdate = request('project.watch.update', {
  input: z =>
    z.object({
      id: z.string().min(1),
      paused: z.boolean().optional(),
    }),
  output: type<{ watch: ProjectWatch }>(),
  callers,
})

const projectWatchRemove = request('project.watch.remove', {
  input: z => z.object({ id: z.string().min(1) }),
  output: type<{ removed: boolean }>(),
  callers,
})

export {
  projectWatchCreate,
  projectWatchesChange,
  projectWatchesList,
  projectWatchOptions,
  projectWatchRemove,
  projectWatchUpdate,
  type ProjectWatch,
  type ProjectWatchOptions,
}
