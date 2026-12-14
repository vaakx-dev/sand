import type { McpGroup, McpTool, McpTools } from '@sand/mcp-server/contract'
import { systemZone } from '@sand/schedules/contract'
import { joinDisposers } from '@sand/util'
import { checkPattern } from '@sand/watches/contract'
import { z } from 'zod'
import { scheduleAdd, scheduleList, schedulePause, scheduleRemove, scheduleRetry, scheduleWatchKinds } from './contract'
import { scheduleLine, scheduleListText, watchKindsText } from './text'

const DEFAULT_LIMIT = 30
const MAX_LIMIT = 200
const MANAGE_ACTIONS = ['pause', 'resume', 'remove', 'retry'] as const

const group: McpGroup = {
  name: 'schedules',
  label: 'Schedules',
  summary: 'manage timed routines and event watches for agents',
}

const patternField = z.string().min(1).superRefine(checkPattern)

const listInput = z.object({
  agentId: z.string().min(1).optional().describe('Target agent id (default: current agent)'),
  paused: z.boolean().optional().describe('Filter to only paused (true) or active (false) schedules'),
  verbose: z.boolean().optional().describe('Include full instructions and watch options instead of 1-line previews'),
  limit: z.number().int().min(1).max(MAX_LIMIT).optional().describe(`Maximum schedules to return (default ${DEFAULT_LIMIT})`),
})

const watchKindsInput = z.object({
  kind: z.string().min(1).optional().describe('Filter to a single watch kind by name'),
})

const addRoutineInput = z.object({
  agentId: z.string().min(1).optional().describe('Target agent id (default: current agent)'),
  name: z.string().trim().min(1).max(60).describe('Short name the user sees'),
  instructions: z.string().trim().min(1).describe('What to do when triggered'),
  at: z.string().optional().describe('Run once at a local time like 2026-11-04 18:00'),
  in_minutes: z.number().int().min(1).optional().describe('Run once, this many minutes from now'),
  repeat: z.string().optional().describe('Cron in local time, like "0 9 * * 1-5"'),
  zone: z.string().optional().describe(`Time zone (default: ${systemZone()})`),
  if_missed: z.enum(['run', 'skip']).optional().describe('Behavior if sand was off when due (default: run)'),
  check: z.string().trim().min(1).optional().describe('Shell command run first; fires only if it exits 0 and prints output'),
  fresh: z.boolean().optional().describe('Run with earlier chat omitted'),
})

const addWatchInput = z.object({
  agentId: z.string().min(1).optional().describe('Target agent id (default: current agent)'),
  name: z.string().trim().min(1).max(60).describe('Short name the user sees'),
  instructions: z.string().trim().min(1).describe('What to do when triggered'),
  watchKind: z.string().min(1).describe('Watch kind name from schedule_watch_kinds'),
  input: z.record(z.string(), z.unknown()).describe('Watch kind fields'),
  include: patternField.optional().describe('Wake only for changes matching this regex (case-insensitive)'),
  exclude: patternField.optional().describe('Never wake for changes matching this regex'),
  cooldown_minutes: z.number().int().positive().optional().describe('Minimum minutes between wakes'),
  max_wakes_per_hour: z.number().int().positive().optional().describe('Maximum wakes per hour'),
  fresh: z.boolean().optional().describe('Run with earlier chat omitted'),
})

const manageInput = z.object({
  action: z.enum(MANAGE_ACTIONS).describe('Operation to perform on the schedule'),
  id: z.string().min(1).describe('Schedule id from schedule_list'),
})

const scheduleListTool: McpTool<typeof listInput> = {
  name: 'schedule_list',
  description: 'List agent routines and event watches with compact 1-line previews.',
  input: listInput,
  access: 'operate',
  act: () => ({ effect: 'read' }),
  group: group.name,
  always: ['bot'],
  async run({ agentId, paused, verbose, limit = DEFAULT_LIMIT }, { call }) {
    const all = await call(scheduleList, { ...(agentId && { agentId }) })
    const filtered = paused === undefined ? all : all.filter(item => item.paused === paused)
    return scheduleListText(filtered.slice(0, limit), { verbose, total: filtered.length })
  },
}

const scheduleWatchKindsTool: McpTool<typeof watchKindsInput> = {
  name: 'schedule_watch_kinds',
  description: 'List available event watch kinds and their input field schemas.',
  input: watchKindsInput,
  access: 'operate',
  act: () => ({ effect: 'read' }),
  group: group.name,
  async run({ kind }, { call }) {
    const kinds = await call(scheduleWatchKinds, {})
    const filtered = kind ? kinds.filter(entry => entry.kind === kind) : kinds
    if (kind && !filtered.length) return `No watch kind named "${kind}".`
    return watchKindsText(filtered)
  },
}

const scheduleAddRoutineTool: McpTool<typeof addRoutineInput> = {
  name: 'schedule_add_routine',
  description: 'Add a timed routine (one-shot or recurring cron) for an agent.',
  input: addRoutineInput,
  access: 'operate',
  act: () => ({ effect: 'run' }),
  group: group.name,
  always: ['bot'],
  async run(input, { call }) {
    const created = await call(scheduleAdd, { kind: 'routine', ...input })
    return `Added schedule ${scheduleLine(created)}`
  },
}

const scheduleAddWatchTool: McpTool<typeof addWatchInput> = {
  name: 'schedule_add_watch',
  description: 'Add an event-driven watch for an agent. Call schedule_watch_kinds first to see valid watchKind schemas.',
  input: addWatchInput,
  access: 'operate',
  act: () => ({ effect: 'run' }),
  group: group.name,
  always: ['bot'],
  async run(input, { call }) {
    const created = await call(scheduleAdd, { kind: 'watch', ...input })
    return `Added schedule ${scheduleLine(created)}`
  },
}

const scheduleManageTool: McpTool<typeof manageInput> = {
  name: 'schedule_manage',
  description: 'Pause, resume, remove, or retry an existing schedule.',
  input: manageInput,
  access: 'operate',
  act: ({ action }) => ({ effect: action === 'remove' ? 'delete' : 'run' }),
  group: group.name,
  always: ['bot'],
  async run({ action, id }, { call }) {
    switch (action) {
      case 'pause':
      case 'resume': {
        const paused = action === 'pause'
        const updated = await call(schedulePause, { id, paused })
        return `${paused ? 'Paused' : 'Resumed'} schedule ${scheduleLine(updated)}`
      }
      case 'remove':
        return (await call(scheduleRemove, { id })) ? `Removed schedule ${id}.` : `No schedule ${id}.`
      case 'retry': {
        const retried = await call(scheduleRetry, { id })
        return `Retrying schedule ${scheduleLine(retried)}`
      }
    }
  },
}

function offerScheduleTools(tools: McpTools) {
  return joinDisposers(
    tools.group(group),
    tools.register(scheduleListTool),
    tools.register(scheduleWatchKindsTool),
    tools.register(scheduleAddRoutineTool),
    tools.register(scheduleAddWatchTool),
    tools.register(scheduleManageTool),
  )
}

export {
  offerScheduleTools,
  scheduleAddRoutineTool,
  scheduleAddWatchTool,
  scheduleListTool,
  scheduleManageTool,
  scheduleWatchKindsTool,
}
