import type { McpGroup, McpTool, McpTools } from '@sand/mcp-server/contract'
import { systemZone } from '@sand/schedules/contract'
import { joinDisposers } from '@sand/util'
import { z } from 'zod'
import { newRoutine, type Routine, routineCreate, routineDelete, routineList, routinePause, routineRetry } from './contract'
import { timeIn, timing, zoneOf } from './time'

const group: McpGroup = { name: 'routines', label: 'Routines', summary: "set a bot's reminders and routines, and list, pause, try again or delete them" }

const always: McpTool['always'] = ['bot']

const self = z.string().optional().describe('The bot (default: you, when you are a bot)')
const id = z.string().describe('The routine id from routine_list')

const createInput = newRoutine(z)
const listInput = z.object({ bot: self })
const pauseInput = z.object({ id, paused: z.boolean().describe('true to pause, false to resume') })
const retryInput = z.object({ id })
const deleteInput = z.object({ id })

const routineLine = ({ id, bot, name, job, when, paused, next, last }: Routine) =>
  [
    `${id} "${name}" for bot ${bot}${job ? `, job ${job}` : ''}: ${timing(when)}`,
    next !== undefined && `next ${timeIn(next, zoneOf(when))}`,
    paused && 'paused',
    last && `last ${last.error ? `${last.outcome}: ${last.error}` : last.outcome}`,
  ]
    .filter(Boolean)
    .join('; ')

const routineText = (routine: Routine) => `- ${routineLine(routine)}\n  Instructions: ${routine.instructions}`

const listText = (routines: Routine[]) => {
  const now = `Now: ${timeIn(Date.now(), systemZone())} (${systemZone()}).`
  return [now, ...(routines.length ? routines.map(routineText) : ['No routines.'])].join('\n')
}

export const routineTools: McpTool[] = [
  {
    name: 'routine_create',
    description: 'Set a bot a reminder or routine: when due, it acts on the instructions in its own chat, even while the user is away. A bot leaves out bot to set its own.',
    input: createInput,
    access: 'operate',
    group: group.name,
    always,
    run: async (input, { call }) => `Set routine ${routineLine(await call(routineCreate, input))}`,
  } satisfies McpTool<typeof createInput>,
  {
    name: 'routine_list',
    description: "List a bot's reminders and routines with when each runs next, and the time now.",
    input: listInput,
    access: 'read',
    group: group.name,
    always,
    run: async (input, { call }) => listText(await call(routineList, input)),
  } satisfies McpTool<typeof listInput>,
  {
    name: 'routine_pause',
    description: 'Pause or resume a reminder or routine.',
    input: pauseInput,
    access: 'operate',
    group: group.name,
    always,
    run: async ({ id, paused }, { call }) => `${paused ? 'Paused' : 'Resumed'} routine ${routineLine(await call(routinePause, { routine: id, paused }))}`,
  } satisfies McpTool<typeof pauseInput>,
  {
    name: 'routine_retry',
    description: 'Run a reminder that failed after its retries once more, now.',
    input: retryInput,
    access: 'operate',
    group: group.name,
    always,
    run: async ({ id }, { call }) => `Running again: routine ${routineLine(await call(routineRetry, { routine: id }))}`,
  } satisfies McpTool<typeof retryInput>,
  {
    name: 'routine_delete',
    description: 'Delete a reminder or routine for good.',
    input: deleteInput,
    access: 'operate',
    group: group.name,
    always,
    run: async ({ id }, { call }) => ((await call(routineDelete, { routine: id })) ? `Deleted routine ${id}.` : `No routine ${id}.`),
  } satisfies McpTool<typeof deleteInput>,
]

export const offerRoutineTools = (found: McpTools) => joinDisposers(found.group(group), ...routineTools.map(tool => found.register(tool)))
