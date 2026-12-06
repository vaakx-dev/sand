import type { McpGroup, McpTool, McpToolContext, McpTools } from '@sand/mcp-server/contract'
import { systemZone } from '@sand/schedules/contract'
import { joinDisposers } from '@sand/util'
import { checkPattern } from '@sand/watches/contract'
import { z } from 'zod'
import {
  scheduleAdd,
  type ScheduleAddInput,
  scheduleKinds,
  scheduleList,
  schedulePause,
  scheduleRemove,
  scheduleRetry,
  scheduleWatchKinds,
} from './contract'
import { scheduleLine, scheduleListText } from './text'

type ScheduleToolInput = z.output<typeof scheduleInput>

const ACTIONS = ['list', 'add', 'pause', 'remove', 'retry'] as const
const READ_ACTIONS = new Set<ScheduleToolInput['action']>(['list'])

const group: McpGroup = {
  name: 'schedules',
  label: 'Schedules',
  summary: 'manage timed routines and event watches for agents',
}

const patternField = z.string().min(1).superRefine(checkPattern)

const scheduleInput = z.object({
  action: z.enum(ACTIONS).describe('The schedule operation to perform'),
  agentId: z.string().min(1).optional().describe('Target agent id (default: current agent)'),
  id: z.string().min(1).optional().describe('Schedule id (required for pause, remove, retry)'),
  paused: z.boolean().optional().describe('Pause with true or resume with false (required for pause)'),
  kind: z.enum(scheduleKinds).optional().describe('Schedule kind for add: routine (timed) or watch (event-driven)'),
  name: z.string().trim().min(1).max(60).optional().describe('Short name the user sees (required for add)'),
  instructions: z.string().trim().min(1).optional().describe('What to do when triggered (required for add)'),
  at: z.string().optional().describe('Routine once at a local time like 2026-11-04 18:00'),
  in_minutes: z.number().int().min(1).optional().describe('Routine once, this many minutes from now'),
  repeat: z.string().optional().describe('Routine cron in local time, like "0 9 * * 1-5"'),
  zone: z.string().optional().describe(`Time zone for routine (default: ${systemZone()})`),
  if_missed: z.enum(['run', 'skip']).optional().describe('Routine behavior if sand was off when due (default: run)'),
  check: z.string().trim().min(1).optional().describe('Routine shell command run first; fires only if it exits 0 and prints output'),
  watchKind: z.string().min(1).optional().describe('Watch kind name from list output (required when kind is watch)'),
  input: z.record(z.string(), z.unknown()).optional().describe('Watch kind fields (required when kind is watch)'),
  include: patternField.optional().describe('Wake only for watch changes matching this regex (case-insensitive)'),
  exclude: patternField.optional().describe('Never wake for watch changes matching this regex'),
  cooldown_minutes: z.number().int().positive().optional().describe('Minimum minutes between watch wakes'),
  max_wakes_per_hour: z.number().int().positive().optional().describe('Maximum watch wakes per hour'),
  fresh: z.boolean().optional().describe('Run with earlier chat omitted'),
})

function required<Value>(value: Value | undefined, field: string): Value {
  if (value === undefined) throw new Error(`Missing required field: ${field}`)
  return value
}

function addPayload(input: ScheduleToolInput): ScheduleAddInput {
  const kind = required(input.kind, 'kind')
  const name = required(input.name, 'name')
  const instructions = required(input.instructions, 'instructions')
  if (kind === 'routine') {
    return {
      kind,
      agentId: input.agentId,
      name,
      instructions,
      at: input.at,
      in_minutes: input.in_minutes,
      repeat: input.repeat,
      zone: input.zone,
      if_missed: input.if_missed,
      check: input.check,
      fresh: input.fresh,
    }
  }
  return {
    kind,
    agentId: input.agentId,
    name,
    instructions,
    watchKind: required(input.watchKind, 'watchKind'),
    input: required(input.input, 'input'),
    include: input.include,
    exclude: input.exclude,
    cooldown_minutes: input.cooldown_minutes,
    max_wakes_per_hour: input.max_wakes_per_hour,
    fresh: input.fresh,
  }
}

async function runSchedule(input: ScheduleToolInput, { call }: McpToolContext) {
  switch (input.action) {
    case 'list': {
      const [items, kinds] = await Promise.all([
        call(scheduleList, { ...(input.agentId && { agentId: input.agentId }) }),
        call(scheduleWatchKinds, {}),
      ])
      return scheduleListText(items, kinds)
    }
    case 'add': {
      const created = await call(scheduleAdd, addPayload(input))
      return `Added schedule ${scheduleLine(created)}`
    }
    case 'pause': {
      const id = required(input.id, 'id')
      const paused = required(input.paused, 'paused')
      const updated = await call(schedulePause, { id, paused })
      return `${paused ? 'Paused' : 'Resumed'} schedule ${scheduleLine(updated)}`
    }
    case 'remove': {
      const id = required(input.id, 'id')
      return (await call(scheduleRemove, { id })) ? `Removed schedule ${id}.` : `No schedule ${id}.`
    }
    case 'retry': {
      const id = required(input.id, 'id')
      const retried = await call(scheduleRetry, { id })
      return `Retrying schedule ${scheduleLine(retried)}`
    }
  }
}

const scheduleTool: McpTool<typeof scheduleInput> = {
  name: 'schedule',
  description: 'List, add, pause, remove, or retry agent routines and event watches.',
  input: scheduleInput,
  access: 'operate',
  act: ({ action }) => ({ effect: READ_ACTIONS.has(action) ? 'read' : 'run' }),
  group: group.name,
  always: ['bot', 'project'],
  run: runSchedule,
}

function offerScheduleTools(tools: McpTools) {
  return joinDisposers(tools.group(group), tools.register(scheduleTool))
}

export { offerScheduleTools, scheduleTool }
