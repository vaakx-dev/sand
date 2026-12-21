import { lengthError } from '@sand/util'
import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { type LastRun, type Missed, systemZone, type When } from '@sand/schedules/contract'
import { checkPattern, type Filter, type Pace } from '@sand/watches/contract'
import { service } from 'drydock'
import type { z } from 'zod'

export { parseCron } from '@sand/schedules/contract'

type ScheduleKind = (typeof scheduleKinds)[number]

interface ScheduleBase {
  id: string
  agentId: string
  name: string
  instructions: string
  paused: boolean
  fresh?: boolean
  created: number
}

interface RoutineScheduleItem extends ScheduleBase {
  kind: 'routine'
  when: When
  missed: Missed
  check?: string
  next?: number
  last?: LastRun
}

interface WatchScheduleItem extends ScheduleBase {
  kind: 'watch'
  watchKind: string
  watchKindLabel: string
  target: string
  filter?: Filter
  pace?: Pace
  info?: Record<string, string>
  changed?: number
  error?: string
}

type ScheduleItem = RoutineScheduleItem | WatchScheduleItem

interface ScheduleWatchKind {
  kind: string
  label: string
  description: string
  input: z.core.JSONSchema.BaseSchema
}

type ScheduleAddRoutineInput = z.output<ReturnType<typeof scheduleAddRoutineInput>>
type ScheduleAddWatchInput = z.output<ReturnType<typeof scheduleAddWatchInput>>
type ScheduleAddInput = z.output<ReturnType<typeof scheduleAddInput>>

interface AgentSchedules {
  list(agentId?: string): ScheduleItem[]
  add(input: ScheduleAddInput): Promise<ScheduleItem>
  update(input: ScheduleUpdateInput): Promise<ScheduleItem>
  run(id: string): Promise<void>
  pause(id: string, paused: boolean): Promise<ScheduleItem>
  remove(id: string): Promise<boolean>
  retry(id: string): Promise<ScheduleItem>
  watchKinds(): ScheduleWatchKind[]
}

const scheduleKinds = ['routine', 'watch'] as const
const callers = 'any'
const scheduleName = schema(z => z.string().trim().min(1).max(60, { error: lengthError }).describe('Short name the user sees (max 60 characters)'))
const agentIdField = schema(z => z.string().min(1).optional().describe('Target agent id (default: current agent)'))
const patternSchema = schema(z => z.string().min(1).superRefine(checkPattern))

const scheduleAddRoutineInput = schema(z =>
  z.object({
    kind: z.literal('routine'),
    agentId: agentIdField(z),
    name: scheduleName(z),
    instructions: z.string().trim().min(1).describe('What to do when due'),
    at: z.string().optional().describe('Once, at a local time like 2026-11-04 18:00'),
    in_minutes: z.number().int().min(1).optional().describe('Once, this many minutes from now'),
    repeat: z.string().optional().describe('Cron in local time, like "0 9 * * 1-5"'),
    zone: z.string().optional().describe(`Default: ${systemZone()}`),
    if_missed: z.enum(['run', 'skip']).optional().describe('If sand was off when due (default run)'),
    check: z.string().trim().min(1).optional().describe('Shell command run first; fires only if it exits 0 and prints output'),
    fresh: z.boolean().optional().describe('Run with earlier chat omitted'),
  }),
)

const scheduleAddWatchInput = schema(z =>
  z.object({
    kind: z.literal('watch'),
    agentId: agentIdField(z),
    name: scheduleName(z),
    instructions: z.string().trim().min(1).describe('What to do when the watch triggers'),
    watchKind: z.string().min(1).describe('Watcher kind from schedule_watch_kinds'),
    input: z.record(z.string(), z.unknown()),
    include: patternSchema(z).optional().describe('Wake only for changes matching this regex (case-insensitive)'),
    exclude: patternSchema(z).optional().describe('Never wake for changes matching this regex'),
    cooldown_minutes: z.number().int().positive().optional().describe('Minimum minutes between wakes'),
    max_wakes_per_hour: z.number().int().positive().optional(),
    fresh: z.boolean().optional().describe('Wake with earlier chat omitted'),
  }),
)

const scheduleAddInput = schema(z =>
  z.discriminatedUnion('kind', [scheduleAddRoutineInput(z), scheduleAddWatchInput(z)]),
)

const scheduleList = request('schedule.list', {
  input: z => z.object({ agentId: agentIdField(z) }),
  output: type<ScheduleItem[]>(),
  callers,
})

const scheduleAdd = request('schedule.add', {
  input: scheduleAddInput,
  output: type<ScheduleItem>(),
  callers,
})

const updateInput = schema(z => z.object({
  id: z.string().min(1),
  name: scheduleName(z),
  instructions: z.string().trim().min(1),
  repeat: z.string().trim().min(1).optional(),
  at: z.number().int().positive().optional(),
}))

type ScheduleUpdateInput = z.output<ReturnType<typeof updateInput>>

const scheduleUpdate = request('schedule.update', { input: updateInput, output: type<ScheduleItem>() })
const scheduleRun = request('schedule.run', { input: z => z.object({ id: z.string().min(1) }), output: type<void>() })

const schedulePause = request('schedule.pause', {
  input: z => z.object({ id: z.string().min(1), paused: z.boolean() }),
  output: type<ScheduleItem>(),
  callers,
})

const scheduleRemove = request('schedule.remove', {
  input: z => z.object({ id: z.string().min(1) }),
  output: type<boolean>(),
  callers,
})

const scheduleRetry = request('schedule.retry', {
  input: z => z.object({ id: z.string().min(1) }),
  output: type<ScheduleItem>(),
  callers,
})

const scheduleWatchKinds = request('schedule.watch.kinds', {
  input: z => z.object({}),
  output: type<ScheduleWatchKind[]>(),
  callers,
})

const schedulesChangeWire = wireEvent<[agentId: string, items: ScheduleItem[]]>('schedules.change')
const agentSchedules = service<AgentSchedules>('agentSchedules')

export {
  agentSchedules,
  scheduleAdd,
  scheduleAddInput,
  scheduleAddRoutineInput,
  scheduleAddWatchInput,
  scheduleKinds,
  scheduleList,
  scheduleName,
  schedulePause,
  scheduleRemove,
  scheduleRetry,
  scheduleRun,
  scheduleUpdate,
  type ScheduleUpdateInput,
  scheduleWatchKinds,
  schedulesChangeWire,
  type AgentSchedules,
  type RoutineScheduleItem,
  type ScheduleAddInput,
  type ScheduleAddRoutineInput,
  type ScheduleAddWatchInput,
  type ScheduleBase,
  type ScheduleItem,
  type ScheduleKind,
  type ScheduleWatchKind,
  type WatchScheduleItem,
}
